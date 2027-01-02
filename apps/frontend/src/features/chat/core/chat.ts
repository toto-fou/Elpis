// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/core/chat.ts — chat component: creates the core state and parts, mounts the chat modules (composer, history, models, voice, images, sampling…), links them and returns the surface read by the root and the domains. */
import { threadRuns } from "@elpis/common/thread-runs";
import type { BetaFeature } from "@elpis/contracts";
import * as Vue from "vue";
import { nextTick, watch } from "vue";
import type { ShallowUnwrapRef } from "vue";

import { t } from "../../../platform/i18n";
import { fmtElapsed, fmtElapsedMs } from "../../../utils/pure-utils";
import type { SessionManager } from "../../auth/session";
import { setupChatSystemSSE } from "../../auth/system-sse";
import type { CtxSse } from "../../auth/system-sse";
import { createComposer } from "../composer/composer";
import type { SlashContext } from "../composer/slash-commands";
import { createChatDrop, isToStore } from "../composer/drop";
import { setupRunDetails } from "../details-run";
import { setupChatHelpersMisc } from "../stream/helpers";
import { setupChatCompressionUI } from "../stream/compression";
import { _thinkingTitle } from "../stream/thinking-title";
import { createChatHistory } from "../history/history";
import { createJobs } from "../jobs/jobs";
import { HttpClient } from "../../../platform/http/client";
import { createSecretsApi } from "../../secrets/api";
import type { SecretsApi } from "../../secrets/api";
import { createSecretsChat } from "../../secrets/chat";
import type { ImagesContext, ImagesRefs, SurfaceImages } from "../../images/images";
import type { SamplingContext, SamplingRefs, SamplingSurface } from "../../settings/sampling";
import type { VoiceContext, VoiceRefs, VoiceSurface } from "../../voice/voice";
import type { HistoryDeps, HistoryRefs } from "../history/history";
import { createChatSearch } from "../history/search";
import { createVirtualScroll } from "../list/virtual-scroll";
import type { ScrollRefs } from "../list/virtual-scroll";
import { countBubbles } from "../list/grouping";
import { setupChatWebshot } from "../message/web-captures";
import { setupChatMessageEdit } from "../message/editing";
import type { EditingRefs } from "../message/editing";
import { createMemoryCards } from "../message/effects";
import { createFileCards, mergeFiles } from "../message/changed-files";
import { setupChatModels } from "../models/models";
import type { ModelsRefs } from "../models/models";
import type { ModelsDomain } from "../page/types";
import { markdownEngine } from "../render/instance";
import { createChatRender } from "../render/chat-render";
import type { ChatRenderRefs } from "../render/chat-render";
import { createManualCompaction } from "./manual-compaction";
import { createToolDeltas } from "./tool-deltas";
import { createSend } from "./send";
import { createChatState, createStreamState } from "./state";
import type { UnsentMessage } from "./state";
import * as formats from "./formats";
import { createApproval } from "./approval";
import { betaOn } from "../../settings/beta";
import { createGeneration } from "./generation";
import type { ChatCore, ChatLinks } from "./links";
import { createChatTools } from "./chat-tools";
import { parseFileBlocks } from "./persistence";
import { createQuestionnaire, normalizeQuestions } from "./questionnaire";
import { createStreamRender } from "./stream-render";
import { createRuns } from "./runs";
import { createViewSegments } from "./view-segments";
import type { ChatContext, Dict, ChatRootRefs } from "./types";
import { createStreamView } from "./stream-view";
import { safely, log } from "../../../platform/log";
import type { SessionTask } from "../tools/types";

/** Chat modules the root provides. */
export interface ChatModules {
  sampling(refs: SamplingRefs, ctx: SamplingContext): SamplingSurface;
  voice(refs: VoiceRefs, ctx: VoiceContext): VoiceSurface;
  images(refs: ImagesRefs, ctx: ImagesContext): SurfaceImages;
  /** Vault client (attached secrets); otherwise a client on the chat session. */
  secrets?(): SecretsApi;
}

/** Chat surface as seen by the templates (refs unwrapped by the root). */
export type SurfaceChat = ShallowUnwrapRef<ReturnType<typeof setupChat>>;

export function setupChat(
  session: SessionManager,
  refs: ChatRootRefs,
  ctx: ChatContext,
  modules: ChatModules,
) {
  const { user, settings, messages, currentChatId, inputMessage, inputRef, isStreaming, isUserScrolling } =
    refs;
  const e = createChatState();
  const f = createStreamState();
  const md = markdownEngine();
  // Table of cross functions, filled below (resolved at call time).
  const l = {} as ChatLinks;
  const c: ChatCore = { r: refs, ctx, e, f, md, l };

  // End of turn: open tabs are rechecked (writes outside the stream).
  watch(isStreaming, (v, before) => {
    if (before && !v) ctx.checkExternalModsSoon?.(500);
  });

  const compression = setupChatCompressionUI(
    Vue,
    { compressionStatus: e.compressionStatus, compressionProgress: e.compressionProgress },
    { _getStreamMsgs: () => l.getStreamMsgs(), _patch: (i, p) => l.patch(i, p) },
  );
  const manual = createManualCompaction(c);
  const search = createChatSearch(Vue, e, { http: ctx.http, showToast: ctx.showToast });
  const sampling = modules.sampling(
    {
      selectedModel: e.selectedModel,
      activeModelIds: e.activeModelIds,
      selectedConnector: e.selectedConnector,
      selectedEngineMeta: e.selectedEngineMeta,
      settings,
      ctxUsage: e.ctxUsage,
    } as unknown as SamplingRefs,
    { http: ctx.http, showToast: ctx.showToast },
  );
  const panels: Record<string, { value: boolean }> = {
    mcp: e.showMcpPanel,
    sampling: sampling.showSamplingPanel,
  };
  // Only one chat panel open at a time; opening it loads what it displays.
  function togglePanel(name: string): void {
    const target = panels[name];
    if (!target) return;
    const open = !target.value;
    for (const p of Object.values(panels)) p.value = false;
    target.value = open;
    if (open && name === "sampling") void sampling.loadEffectiveParams(e.selectedModel.value);
  }

  const tools = createChatTools(c, session);
  // Approvals: the chat's own mode, else the account's default; the chip and /mode exist while the beta is on.
  const chatApprovalModeDefault = Vue.computed(() => settings.value.approval_mode_default ?? "standard");
  const chatApprovalMode = Vue.computed(() => e.approvalMode.value ?? chatApprovalModeDefault.value);
  const approvalsOn = Vue.computed(() => betaOn(settings.value, "approvals"));
  const secretsChat = createSecretsChat({
    api: modules.secrets?.() ?? createSecretsApi(new HttpClient(session)),
    currentChatId,
    toast: ctx.showToast,
  });
  const composer = createComposer(
    Vue,
    { inputRef, inputMessage, attachedFiles: e.attachedFiles, isStreaming },
    {
      http: ctx.http,
      showToast: ctx.showToast,
      letOpen: tools.letOpen,
      openRefusal: tools.openRefusal,
      sendMessage: () => l.sendMessage(),
      get autoResize() {
        return ctx.autoResize;
      },
      openSettingsTab: (tab: string) => ctx.openSettingsTab?.(tab),
      slash: () => slashContext,
      get userName() {
        const u = user.value;
        return (u && (u.display_name || u.username)) || "";
      },
    },
  );
  const captures = setupChatWebshot(Vue, { messages });
  const voice = modules.voice(
    { settings, features: refs.features, inputMessage, inputRef, messages },
    {
      http: ctx.http,
      showToast: ctx.showToast,
      get announce() {
        return ctx.announce;
      },
      get autoResize() {
        return ctx.autoResize;
      },
      get nextTick() {
        return nextTick;
      },
    },
  );
  const moduleImages = modules.images(
    { settings },
    {
      showToast: ctx.showToast,
      openInStudio: (id) => ctx.openInStudio?.(id) ?? Promise.resolve(),
    },
  );

  const render = createStreamRender(c);
  const runs = createRuns(c, session);
  const scrollWindow = createVirtualScroll(
    Vue,
    { messages, chatContainer: e.chatContainer, isUserScrolling } as unknown as ScrollRefs,
    ctx,
  );
  const chatRender = createChatRender(
    md,
    Vue,
    {
      messages,
      currentChatId,
      user,
      settings,
      inputRef,
      chatContainer: e.chatContainer,
      currentChatTitle: e.currentChatTitle,
    } as unknown as ChatRenderRefs,
    ctx,
  );
  const messageSearchCount = Vue.computed(() => {
    const q = (search.messageSearchQ.value || "").toLowerCase();
    if (!q) return 0;
    return countBubbles(messages.value, (m) => (m.content ? m.content.toLowerCase().includes(q) : false));
  });
  const deltas = createToolDeltas(c);
  const help = setupChatHelpersMisc(
    Vue,
    { settings },
    {
      http: ctx.http,
      _getStreamMsgs: () => l.getStreamMsgs(),
      _patch: (i, p) => l.patch(i, p),
    },
  );
  const filesCard = createFileCards(Vue, { settings }, ctx as Parameters<typeof createFileCards>[2]);
  const memoryCards = createMemoryCards(Vue, { currentChatId }, ctx);
  const detailsRun = setupRunDetails(Vue, ctx);
  const edition = setupChatMessageEdit(
    Vue,
    { messages, isStreaming, isUserScrolling } as unknown as EditingRefs,
    {
      scrollToBottom: (force) => l.scrollToBottom(force),
      generateResponse: (draft) => l.generateResponse(draft),
      openConfirm: ctx.openConfirm,
      resetDiffCardState: filesCard.resetDiffCardState,
      sweepOrphanCharts: chatRender.sweepOrphanCharts,
    },
  );
  const streamView = createStreamView(c);
  const generation = createGeneration(c, session);
  const inputMenuOpen = (): boolean => !!composer.showSlash.value || !!composer.showMentionDropdown.value;
  const questionnaire = createQuestionnaire(c, inputMenuOpen);
  const approval = createApproval(c, () => inputMenuOpen() || !!e.askUserPanel.value?.open);
  const segments = createViewSegments(c, (s) => memoryCards.toolStepsForDisplay(s));
  const models = setupChatModels(
    Vue,
    {
      availableModels: e.availableModels,
      selectedModel: e.selectedModel,
      activeModelIds: e.activeModelIds,
      llmHealth: e.llmHealth,
      isLoadingModel: e.isLoadingModel,
      showModelProps: e.showModelProps,
      modelPropsData: e.modelPropsData,
      modelPropsLoading: e.modelPropsLoading,
      showModelManager: e.showModelManager,
      selectedConnector: e.selectedConnector,
      selectedEngineMeta: e.selectedEngineMeta,
      modelChoice: Vue.computed(() => settings.value["enable_model_selector"] !== false),
    } as ModelsRefs,
    ctx,
  );
  const history = createChatHistory(
    Vue,
    {
      messages,
      currentChatId,
      currentChatTitle: e.currentChatTitle,
      currentView: refs.currentView,
      isStreaming,
      isThinking: e.isThinking,
      statusText: e.statusText,
      isUserScrolling,
      chats: e.chats,
      inputRef,
      attachedFiles: e.attachedFiles,
      user,
      chatProject: refs.chatProject,
    } as unknown as HistoryRefs,
    {
      http: ctx.http,
      showToast: ctx.showToast,
      openConfirm: ctx.openConfirm,
      openPrompt: (t: string, v?: string) => ctx.openPrompt(t, v).then((x) => x ?? null),
      showSidebar: ctx.showSidebar ?? Vue.ref(false),
      clearSavedSession: () => ctx.clearSavedSession?.(),
      announce: (m: string) => ctx.announce?.(m),
    },
    {
      countActiveJobs: (ids: readonly string[]) => jobs.jobsCountActive(ids),
      detachFromStream: () => void runs.detachFromStream(),
      leaveComposer: () => send.leaveComposer(),
      chatGone: (id: string) => {
        for (const { run } of f.unsent) if (run.chatId === id) run.chatId = null;
        if (!currentChatId.value && !messages.value.length) send.giveBack("");
      },
      stopRunForChat: (id: string) => runs.stopRunForChat(id),
      attachRun: (id: string, st: Dict) => runs.attachRun(id, st),
      followRun: (id: string, o: { silent: boolean }) => runs.followRun(id, o),
      _parseFileBlocks: parseFileBlocks,
      threadRead: (id: string, msgs: readonly Dict[]) => {
        f.knownRuns = threadRuns(msgs);
        send.giveBack(id);
      },
      scrollToBottom: (force?: boolean) => l.scrollToBottom(force),
      settleScrollBottom: () => render.settleScrollBottom(),
      _revokeAllWebShotBlobs: captures._revokeAllWebShotBlobs,
      _vsReset: scrollWindow._vsReset,
      _vsInitTail: scrollWindow._vsInitTail,
      clearChartInstances: chatRender.clearChartInstances,
      resetDiffCardState: filesCard.resetDiffCardState,
      resetMessageSearch: search.resetMessageSearch,
      cancelEditMessage: edition.cancelEditMessage,
      setTodoList: (t: readonly unknown[]) => {
        e.todoList.value = (Array.isArray(t) ? t : []) as SessionTask[];
        e.todoPanelOpen.value = false;
      },
      activeToolCats: tools.activeToolCats,
      applyChatTools: tools.applyChatTools,
      defaultToolKeys: tools.defaultToolKeys,
      resetSlash: composer.slashClose,
      clearPinnedSkills: () => {
        composer.pinnedSkills.value = [];
      },
      resetAskUser: questionnaire.resetAskUser,
      closeTaskModal: segments.closeTaskModal,
      applyChatPlanMode: tools.applyChatPlanMode,
      applyChatApprovals: tools.applyChatApprovals,
      applyChatSecrets: (ids: unknown, id: string) => secretsChat.applyFromChat(ids, id),
      applyChatCtxUsage: (u: unknown, id: string) => tools.applyChatCtxUsage(u, id),
    } as unknown as HistoryDeps,
  );
  // An open questionnaire, or one with kept answers, holds wake-ups like typing does.
  const activeQuestionnaire = Vue.computed(() => {
    const p = e.askUserPanel.value;
    return !!p && (p.open || p.items.some((x) => x._sel.length > 0 || x._free.trim() !== ""));
  });
  const jobs = createJobs(
    { currentChatId, inputMessage, isStreaming, activeQuestionnaire },
    {
      http: ctx.http,
      showToast: ctx.showToast,
      openConfirm: (t, x, d, o) => ctx.openConfirm(t, x ?? "", d, o),
      ...(ctx.openInEditor ? { openInEditor: ctx.openInEditor } : {}),
      loadChat: (id, o) => history.loadChat(id, o),
      reattachOrFollow: (id, wake) => runs.reattachOrFollow(id, wake),
    },
  );
  const drop = createChatDrop(
    Vue,
    { attachedFiles: e.attachedFiles },
    {
      http: ctx.http,
      showToast: ctx.showToast,
      letOpen: tools.letOpen,
      openRefusal: tools.openRefusal,
      openInEditor: (path) => ctx.openInEditor?.(path),
      get fileInput() {
        return ctx.fileInput;
      },
    },
  );
  const send = createSend(c, {
    closeMentionDropdown: composer.closeMentionDropdown,
    slashEnter: composer.slashEnter,
    pinnedSkills: composer.pinnedSkills,
    ensureServerChat: generation.ensureServerChat,
    startNewChat: () => history.startNewChat(),
    storeFiles: drop.storeFiles,
    stopStoring: drop.stopStoring,
  });
  const sse = setupChatSystemSSE(
    { user, isLoadingModel: e.isLoadingModel as unknown as Vue.Ref<boolean>, isStreaming },
    ctx as unknown as CtxSse,
    {
      onReconnect: () => {
        void models.loadAvailableModels();
        void history.loadChatsList();
        void runs.refreshActiveRuns();
        void runs.resync();
        void jobs.jobsReload();
        ctx.refreshNotifBadge?.();
      },
      onModelStatus: (data) => models._applyModelData(data),
      onModelChanged: () => void models.loadAvailableModels(),
      onNotification: (data) => ctx.onNotificationEvent?.(data),
      onChatRun: (data) => runs.onChatRun(data),
      onChatJob: (data) => jobs.jobsOnChatJob(data),
      onChatWake: (data) => jobs.jobsOnChatWake(data),
      pollModels: () => void models.loadAvailableModels(),
    },
    { session },
  );

  // Title generated by the model: rename flash on the header and the sidebar entry.
  let titleTimer: ReturnType<typeof setTimeout> | null = null;
  function flashRenamedTitle(entry: { _renamed?: boolean } | undefined): void {
    e.titleFlash.value = true;
    if (titleTimer) clearTimeout(titleTimer);
    titleTimer = setTimeout(() => {
      e.titleFlash.value = false;
    }, 1600);
    if (entry) {
      entry._renamed = true;
      setTimeout(() => {
        entry._renamed = false;
      }, 1600);
    }
  }

  Object.assign(l, {
    ...render,
    ...generation,
    ...runs,
    ...streamView,
    ...send,
    ...deltas,
    ...manual,
    ...history,
    ...models,
    ...questionnaire,
    ...tools,
    ...filesCard,
    ...chatRender,
    isEditing: () => edition.editingMessageIndex.value !== null,
    vsEnsureTail: scrollWindow._vsEnsureTail,
    estimateCompressionMs: compression._estimateCompressionMs,
    recordCompressionDuration: compression._recordCompressionDuration,
    startCompressionTick: compression._startCompressionTick,
    stopCompressionTick: compression._stopCompressionTick,
    normalizeAskUser: normalizeQuestions,
    flashRenamedTitle,
    mergeFilesChanged: (idx: number, files: unknown) => {
      if (!Array.isArray(files) || !files.length) return;
      const cur = l.getStreamMsgs()[idx];
      if (cur) l.patch(idx, { files_changed: mergeFiles(cur.files_changed, files) });
    },
    extractAndStoreDiffStats: (idx: number, path: string, resultStr: unknown) => {
      try {
        const p: unknown = JSON.parse(typeof resultStr === "string" && resultStr ? resultStr : "{}");
        if (!p || typeof p !== "object" || typeof (p as Dict)["lines_added"] !== "number") return;
        const cur = l.getStreamMsgs()[idx];
        if (!cur) return;
        const before = (cur["_diffStats"] || {}) as Dict;
        const o = p as Dict;
        l.patch(idx, {
          _diffStats: {
            ...before,
            [path]: { additions: o["lines_added"], deletions: o["lines_removed"] || 0 },
          },
        });
      } catch (err) {
        log.debug("[chat] tool result is not JSON", err instanceof Error ? err.name : "unknown");
      }
    },
    recordDiffForMessage: help._recordDiffForMessage,
    relPath: (p: string) => String(help._relPath(p)),
    prefetchSandboxFile: help._prefetchSandboxFile,
    thinkingTitle: _thinkingTitle,
    voice: () => voice,
    cleanSamplingOverride: () => sampling._cleanSamplingOverride(),
    thinkingBudget: () => sampling.samplingOverride.value.thinking_budget_tokens,
    pinnedSkillNames: () => composer.pinnedSkills.value.map((s) => s.name),
    pendingSecrets: () => secretsChat.pending(),
    sentSecrets: (id: string) => secretsChat.sent(id),
    clearPinnedSkills: () => {
      composer.pinnedSkills.value = [];
    },
  } satisfies ChatLinks);

  // Session cleanup: a deliberate departure stops the turn, a plain expiry lets the run finish.
  function resetOnLogout(explicit?: boolean): void {
    safely("[chat] voice cancel on logout", () => voice.cancelVoice());
    if (explicit) generation.stopGeneration();
    else {
      e.abortController.value?.abort();
      e.abortController.value = null;
      isStreaming.value = false;
      e.isThinking.value = false;
      e.statusText.value = "";
    }
    runs.stopFollowRun();
    runs.forgetRuns();
    for (const { run } of f.unsent) run.stopped = true;
    f.unsent = [];
    f.knownRuns.clear();
    e.assistantForm.value = { open: false, id: "", values: {} };
    composer.slashClose();
    composer.cancelTemplateFill();
    e.attachedFiles.value = [];
    questionnaire.resetAskUser();
    inputMessage.value = "";
    composer.pinnedSkills.value = [];
    secretsChat.clear();
    search.closeChatSearch();
    if (history.chatSelectMode.value) history.toggleChatSelectMode();
    e.todoList.value = [];
    e.queueStatus.value = null;
    jobs.jobsReset();
    safely("[chat] system events disconnect on logout", () => sse.disconnectSystemEvents());
  }

  function startChatTitleEdit(): void {
    if (!currentChatId.value) return;
    e.chatTitleDraft.value = e.currentChatTitle.value || "";
    e.editingChatTitle.value = true;
    void nextTick(() => {
      const el = document.getElementById("chat-title-edit-input") as HTMLInputElement | null;
      el?.focus();
      el?.select();
    });
  }

  async function commitChatTitleEdit(): Promise<void> {
    if (!e.editingChatTitle.value) return;
    const id = currentChatId.value;
    const draft = (e.chatTitleDraft.value || "").trim();
    e.editingChatTitle.value = false;
    if (!id || !draft || draft === e.currentChatTitle.value) return;
    await history._doRenameChat(id, draft);
  }

  function cancelChatTitleEdit(): void {
    e.editingChatTitle.value = false;
    e.chatTitleDraft.value = "";
  }

  /** The tab was reloaded: the messages the server had not accepted wait for their chat to be read again. */
  function restoreUnsent(left: readonly UnsentMessage[]): void {
    for (const { text, files, skills, run } of left) {
      for (const { name } of files.filter(isToStore))
        ctx.showToast(t("chat:composer.drop.store_failed", { name }), "error");
      const kept = files.filter((x) => !isToStore(x)).map(({ file: _, ...x }) => x);
      f.unsent.push({ text, files: kept, skills, run: { id: run.id, chatId: run.chatId } });
    }
  }

  /** Opens a chat found by a search, at the first place that has these words. */
  async function openFound(id: string, words: string): Promise<void> {
    await history.loadChat(id);
    if (String(currentChatId.value) === id) await search.searchMessages(words);
  }

  // Secrets changed in Settings › Secrets: menus re-read, chips resynced.
  const onSecrets = (): void => secretsChat.accountChanged();
  window.addEventListener("secrets:changed", onSecrets);
  Vue.onScopeDispose(() => window.removeEventListener("secrets:changed", onSecrets));

  const composerPlaceholder = Vue.computed(() =>
    window.innerWidth < 640 ? t("chat:core.composer.placeholder") : t("chat:core.composer.placeholder_files"),
  );
  // The settings give the root its `pinnedServers` and `loadLlmConnectors`: the chat's own stay between its parts.
  const { pinnedServers: _pinned, ...shownTools } = tools;
  const { loadLlmConnectors: _load, ...shownModels } = models;
  const surface = {
    ...moduleImages,
    ...jobs,
    ...detailsRun,
    ...formats,
    ...e,
    ...manual,
    ...search,
    ...shownTools,
    ...edition,
    ...shownModels,
    ...sampling,
    ...scrollWindow,
    ...runs,
    ...composer,
    ...questionnaire,
    ...approval,
    approvalsOn,
    chatApprovalMode,
    chatApprovalModeDefault,
    ...send,
    ...chatRender,
    ...history,
    ...generation,
    ...streamView,
    ...segments,
    ...render,
    ...drop,
    ...sse,
    ...captures,
    ...voice,
    ...filesCard,
    ...memoryCards,
    cacheConversation: Vue.computed(() => formats.conversationCacheOf(messages.value, e.selectedModel.value)),
    secretsChat,
    secretsAttaches: secretsChat.attached,
    detachSecret: (id: number) => secretsChat.detach(id),
    secretsMenu: secretsChat.menu,
    openSecretsMenu: secretsChat.openMenu,
    toggleSecret: secretsChat.toggle,
    messageSearchCount,
    togglePanel,
    // The open questionnaire, then the approval card, come before the composer, unless a "/" or "@" menu awaits the key.
    handleInputKeydown: (ev: KeyboardEvent) => {
      if (!questionnaire.askUserKeydown(ev) && !approval.approvalKeydown(ev)) composer.handleInputKeydown(ev);
    },
    fmtElapsed,
    fmtElapsedMs,
    startChatTitleEdit,
    commitChatTitleEdit,
    cancelChatTitleEdit,
    composerPlaceholder,
    openFound,
    unsent: () => f.unsent,
    restoreUnsent,
    resetOnLogout,
  };

  // The "/" menu acts on the chat its components see, and opens the pages of the application.
  const slashRefs = {
    ...refs,
    ...surface,
    loadModels: () => Promise.all([models.loadAvailableModels(), models.loadLlmConnectors()]),
    detachSecrets: secretsChat.detachAll,
    get agents() {
      return ctx.agentsCommand ?? null;
    },
    get routines() {
      return ctx.routines ?? null;
    },
    get sandbox() {
      return ctx.sandbox ?? null;
    },
    isBetaAvailable: (id: BetaFeature) => ctx.isBetaAvailable?.(id) ?? true,
    openSettingsTab: (tab?: string) => ctx.openSettingsTab?.(tab),
    openHelp: () => ctx.openHelp?.(),
    goToAdmin: (page: string) => ctx.goToAdmin?.(page),
  };
  // The models keep the looser types of their module, as for the components.
  const slashContext: SlashContext = Vue.proxyRefs(slashRefs) satisfies Omit<
    SlashContext,
    keyof ModelsDomain
  > as unknown as SlashContext;
  return surface;
}
