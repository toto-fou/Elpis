// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/core/chat.ts — chat component: creates the core state and parts, mounts the chat modules (composer, history, models, voice, images, sampling…), links them and returns the surface read by the root and the domains. */
import * as Vue from "vue";
import { nextTick, watch } from "vue";
import type { ShallowUnwrapRef } from "vue";

import { t } from "../../../platform/i18n";
import { fmtElapsed, fmtElapsedMs } from "../../../utils/pure-utils";
import type { SessionManager } from "../../auth/session";
import { setupChatSystemSSE } from "../../auth/system-sse";
import type { CtxSse } from "../../auth/system-sse";
import { createComposer } from "../composer/composer";
import { createChatDrop } from "../composer/drop";
import { setupRunDetails } from "../details-run";
import { setupChatHelpersMisc } from "../stream/helpers";
import { setupChatCompressionUI } from "../stream/compression";
import { _thinkingTitle } from "../stream/thinking-title";
import { createChatHistory } from "../history/history";
import { createJobs } from "../jobs/jobs";
import { imageInitialProgress } from "../../images/formats";
import { HttpClient } from "../../../platform/http/client";
import { createSecretsApi } from "../../secrets/api";
import type { SecretsApi } from "../../secrets/api";
import { createSecretsChat } from "../../secrets/chat";
import type { ImageRequest } from "../../images/formats";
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
import { markdownEngine } from "../render/instance";
import { createChatRender } from "../render/chat-render";
import type { ChatRenderRefs } from "../render/chat-render";
import { createManualCompaction } from "./manual-compaction";
import { createToolDeltas } from "./tool-deltas";
import { createSend } from "./send";
import { createChatState, createStreamState } from "./state";
import * as formats from "./formats";
import { createGeneration } from "./generation";
import type { ChatCore, ChatLinks } from "./links";
import { createChatTools } from "./chat-tools";
import { parseFileBlocks } from "./persistence";
import { createQuestionnaire, normalizeQuestions } from "./questionnaire";
import { createStreamRender } from "./stream-render";
import { createRuns } from "./runs";
import { createViewSegments } from "./view-segments";
import type { ChatContext, ChatMessageData, Dict, ChatRootRefs } from "./types";
import { createStreamView } from "./stream-view";
import { log } from "../../../platform/log";
import type { SessionTask } from "../tools/types";

/** Chat modules the root provides: the console embeds only those it mounts. */
export interface ChatModules {
  sampling(refs: SamplingRefs, ctx: SamplingContext): SamplingSurface;
  voice(refs: VoiceRefs, ctx: VoiceContext): VoiceSurface;
  images(refs: ImagesRefs, ctx: ImagesContext): SurfaceImages;
  /** Vault client (attached secrets, `/secret`); otherwise a client on the chat session. */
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
  const search = createChatSearch(Vue, {}, { http: ctx.http, showToast: ctx.showToast });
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
  const secretsChat = createSecretsChat({
    api: modules.secrets?.() ?? createSecretsApi(new HttpClient(session)),
    currentChatId,
    toast: ctx.showToast,
  });
  let images: SurfaceImages | null = null;
  const composer = createComposer(
    Vue,
    { inputRef, inputMessage, attachedFiles: e.attachedFiles, isStreaming },
    {
      http: ctx.http,
      showToast: ctx.showToast,
      sendMessage: () => l.sendMessage(),
      manualCompress: () => l.manualCompress(),
      setPlanMode: (on: boolean) => tools.setPlanMode(on),
      get autoResize() {
        return ctx.autoResize;
      },
      openSettingsTab: (tab: string) => ctx.openSettingsTab?.(tab),
      openHelp: (section?: string) => ctx.openHelp?.(section),
      get env() {
        return {
          chatId: currentChatId.value,
          isStreaming: isStreaming.value,
          planMode: e.planMode.value,
          imageAvailable: !!images?.imageAvailable.value,
        };
      },
      imageSlash: (raw: unknown) => send.runImageSlash(raw),
      openAssistant: (id: string, pre?: Record<string, string>) => send.openAssistant(id, pre),
      get jobs() {
        return jobs.jobsSlash;
      },
      secrets: secretsChat.command,
      get agents() {
        return ctx.agentsCommand ?? null;
      },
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
  images = modules.images(
    { settings, isStreaming, attachedFiles: e.attachedFiles, currentChatId },
    {
      showToast: ctx.showToast,
      focusInput: () => void nextTick(() => inputRef.value?.focus()),
      openChat: (id: unknown) => history.loadChat(String(id)),
    },
  );
  const moduleImages = images;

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
      generateResponse: () => l.generateResponse(),
      openConfirm: ctx.openConfirm,
      resetDiffCardState: filesCard.resetDiffCardState,
      sweepOrphanCharts: chatRender.sweepOrphanCharts,
    },
  );
  const streamView = createStreamView(c);
  const generation = createGeneration(c, session);
  const questionnaire = createQuestionnaire(
    c,
    () => !!composer.showSlash.value || !!composer.showMentionDropdown.value,
  );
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
    } as ModelsRefs,
    ctx,
  );
  const composerTyped = composer as typeof composer & {
    pinnedSkills: { value: { name: string; description?: string; domain?: string }[] };
    resetSlash(): void;
    slashResolve(text: string): unknown;
    slashRun(entry: unknown): Promise<unknown>;
    slashDismiss(): void;
  };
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
      stopRunForChat: (id: string) => runs.stopRunForChat(id),
      attachRun: (id: string, st: Dict) => runs.attachRun(id, st),
      followRun: (id: string, o: { silent: boolean }) => runs.followRun(id, o),
      _parseFileBlocks: parseFileBlocks,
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
      resetSlash: composerTyped.resetSlash,
      resetImageCompose: moduleImages.closeImageMode,
      clearPinnedSkills: () => {
        composerTyped.pinnedSkills.value = [];
      },
      resetAskUser: questionnaire.resetAskUser,
      closeTaskModal: segments.closeTaskModal,
      applyChatPlanMode: tools.applyChatPlanMode,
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
      ...(typeof ctx.openInEditor === "function"
        ? { openInEditor: ctx.openInEditor as (path: string) => unknown }
        : {}),
      loadChat: (id, o) => history.loadChat(id, o),
      reattachOrFollow: (id, wake) => runs.reattachOrFollow(id, wake),
    },
  );
  const send = createSend(c, {
    closeMentionDropdown: composer.closeMentionDropdown,
    slashResolve: composerTyped.slashResolve,
    slashRun: composerTyped.slashRun,
    slashDismiss: composerTyped.slashDismiss,
    pinnedSkills: composerTyped.pinnedSkills,
    images: moduleImages,
    ensureServerChat: (s) => generation.ensureServerChat(s),
    startNewChat: () => history.startNewChat(),
  });
  const repo = createChatDrop(Vue, { attachedFiles: e.attachedFiles }, ctx);
  const sse = setupChatSystemSSE(
    { user, isLoadingModel: e.isLoadingModel as unknown as Vue.Ref<boolean>, isStreaming },
    ctx as unknown as CtxSse,
    {
      onReconnect: () => {
        void models.loadAvailableModels();
        void history.loadChatsList();
        void jobs.jobsReload();
        ctx.refreshNotifBadge?.();
      },
      onModelStatus: (data) => models._applyModelData(data),
      onModelChanged: () => void models.loadAvailableModels(),
      onNotification: (data) => ctx.onNotificationEvent?.(data),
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
    getStreamMsgs: render.getStreamMsgs,
    streamIdx: render.streamIdx,
    patch: render.patch,
    setMsgUi: render.setMsgUi,
    scrollToBottom: render.scrollToBottom,
    vsEnsureTail: scrollWindow._vsEnsureTail,
    stopThinkFlush: render.stopThinkFlush,
    stopPreContentFlush: render.stopPreContentFlush,
    flushPreContentBuf: render.flushPreContentBuf,
    flushThinkBuf: render.flushThinkBuf,
    stopStreamFlush: render.stopStreamFlush,
    armStreamFlush: render.armStreamFlush,
    receiveBody: render.receiveBody,
    receiveThinking: render.receiveThinking,
    receiveNarration: render.receiveNarration,
    abandonStream: render.abandonStream,
    applyPreRender: render.applyPreRender,
    applyStreamRender: render.applyStreamRender,
    freezeBody: render.freezeBody,
    flushShellPend: render.flushShellPend,
    armShell: render.armShell,
    shellFoldPend: render.shellFoldPend,
    seedLiveCtx: generation.seedLiveCtx,
    clearLiveCtx: generation.clearLiveCtx,
    getCtxSize: generation.getCtxSize,
    ctxGaugeApplicable: generation.ctxGaugeApplicable,
    markRunActive: runs.markRunActive,
    markRunDone: runs.markRunDone,
    stopFollowRun: runs.stopFollowRun,
    followRun: runs.followRun,
    setFollowBubble: runs.setFollowBubble,
    reattachOrFollow: runs.reattachOrFollow,
    handleStreamEvent: streamView.handleStreamEvent,
    doGenerate: generation.doGenerate,
    generateResponse: generation.generateResponse,
    sendMessage: send.sendMessage,
    stopGeneration: generation.stopGeneration,
    closeToolStreamsFor: deltas.closeToolStreamsFor,
    purgeToolStreams: deltas.purgeToolStreams,
    clearToolStreams: deltas.clearToolStreams,
    finalizeAllToolStreams: deltas.finalizeAllToolStreams,
    cancelAllToolStreams: deltas.cancelAllToolStreams,
    handleToolCallDelta: deltas.handleToolCallDelta,
    finalizeToolStream: deltas.finalizeToolStream,
    resetToolStreamsForIter: deltas.resetToolStreamsForIter,
    noteDeltaStatus: deltas.noteDeltaStatus,
    forgetDeltaNames: deltas.forgetDeltaNames,
    resetDeltaStatus: deltas.resetDeltaStatus,
    forgetDeltaLabel: deltas.forgetDeltaLabel,
    refreshCompressionState: manual.refreshCompressionState,
    manualCompress: manual.manualCompress,
    estimateCompressionMs: compression._estimateCompressionMs,
    recordCompressionDuration: compression._recordCompressionDuration,
    startCompressionTick: compression._startCompressionTick,
    stopCompressionTick: compression._stopCompressionTick,
    loadChatsList: history.loadChatsList,
    loadChat: history.loadChat,
    loadAvailableModels: models.loadAvailableModels,
    loadLlmConnectors: models.loadLlmConnectors,
    resetAskUser: questionnaire.resetAskUser,
    openAskUser: questionnaire.openAskUser,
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
    imageInitialProgress: (req: unknown) => imageInitialProgress(req as ImageRequest | null),
    imageGenFor: (msgs: readonly unknown[]) => {
      for (let i = msgs.length - 1; i >= 0; i--) {
        const m = msgs[i] as ChatMessageData | undefined;
        if (m && m.role === "user") return (m.image_request as Dict | undefined) || null;
      }
      return null;
    },
    cleanSamplingOverride: () => sampling._cleanSamplingOverride(),
    thinkingBudget: () => sampling.samplingOverride.value.thinking_budget_tokens,
    excludedNames: tools.excludedNames,
    pinnedServers: tools.pinnedServers,
    pinnedSkillNames: () => (composerTyped.pinnedSkills.value || []).map((s) => s.name),
    pendingSecrets: () => secretsChat.pending(),
    sentSecrets: (id: string) => secretsChat.sent(id),
    clearPinnedSkills: () => {
      composerTyped.pinnedSkills.value = [];
    },
    cancelPendingChatSearch: () => search.cancelPendingSearch(),
    resetDiffCardState: filesCard.resetDiffCardState,
    autoResize: chatRender.autoResize,
  } satisfies ChatLinks);

  // Session cleanup: a deliberate departure stops the turn, a plain expiry lets the run finish.
  function resetOnLogout(explicit?: boolean): void {
    try {
      voice.cancelVoice();
    } catch (err) {
      log.debug("[chat] voice cancel on logout", err);
    }
    if (explicit) generation.stopGeneration();
    else {
      try {
        e.abortController.value?.abort();
      } catch (err) {
        log.debug("[chat] abort on logout", err);
      }
      e.abortController.value = null;
      isStreaming.value = false;
      e.isThinking.value = false;
      e.statusText.value = "";
    }
    runs.stopFollowRun();
    runs.forgetRuns();
    e.assistantForm.value = { open: false, id: "", values: {} };
    e.attachedFiles.value = [];
    questionnaire.resetAskUser();
    inputMessage.value = "";
    composerTyped.pinnedSkills.value = [];
    secretsChat.clear();
    e.todoList.value = [];
    e.queueStatus.value = null;
    jobs.jobsReset();
    try {
      sse.disconnectSystemEvents();
    } catch (err) {
      log.debug("[chat] system events disconnect on logout", err);
    }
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

  // Secrets changed in Settings › Secrets: /secret menus re-read, bullets resynced.
  const onSecrets = (): void => secretsChat.accountChanged();
  window.addEventListener("secrets:changed", onSecrets);
  Vue.onScopeDispose(() => window.removeEventListener("secrets:changed", onSecrets));

  const composerPlaceholder = Vue.computed(() =>
    window.innerWidth < 640 ? t("chat:core.composer.placeholder") : t("chat:core.composer.placeholder_files"),
  );
  const samplingRef = sampling;
  const v = voice;

  return {
    ...moduleImages,
    ...jobs,
    ...detailsRun,
    chats: e.chats,
    currentChatTitle: e.currentChatTitle,
    titleFlash: e.titleFlash,
    chatContainer: e.chatContainer,
    isThinking: e.isThinking,
    statusText: e.statusText,
    reconnecting: e.reconnecting,
    todoList: e.todoList,
    todoPanelOpen: e.todoPanelOpen,
    composeColRef: e.composeColRef,
    chatBottomPad: e.chatBottomPad,
    scrollBtnBottom: e.scrollBtnBottom,
    compressionStatus: e.compressionStatus,
    compressionProgress: e.compressionProgress,
    compressionCapped: e.compressionCapped,
    abortController: e.abortController,
    pendingWrite: e.pendingWrite,
    compressionState: e.compressionState,
    manualCompressBusy: e.manualCompressBusy,
    manualCompress: manual.manualCompress,
    compactionNotice: e.compactionNotice,
    manualCompressChatId: e.manualCompressChatId,
    fmtNoticeTs: formats.fmtNoticeTs,
    conversationTooLong: e.conversationTooLong,
    ctxRealPct: e.ctxRealPct,
    ctxUsage: e.ctxUsage,
    cacheConversation: Vue.computed(() => formats.conversationCacheOf(messages.value, e.selectedModel.value)),
    fmtCtxUsage: formats.fmtCtxUsage,
    applyChatCtxUsage: tools.applyChatCtxUsage,
    toolLimitLabel: formats.toolLimitLabel,
    editingMessageIndex: edition.editingMessageIndex,
    editMessageText: edition.editMessageText,
    chatSearch: search.chatSearch,
    chatSearchResults: search.chatSearchResults,
    isSearchingChats: search.isSearchingChats,
    searchOpen: search.searchOpen,
    chatSearchRef: search.chatSearchRef,
    openChatSearch: search.openChatSearch,
    closeChatSearch: search.closeChatSearch,
    attachedFiles: e.attachedFiles,
    localTools: e.localTools,
    mcpUserCategories: e.mcpUserCategories,
    showMcpPanel: e.showMcpPanel,
    secretsChat,
    secretsAttaches: secretsChat.attached,
    detachSecret: (id: number) => secretsChat.detach(id),
    secretsMenu: secretsChat.menu,
    openSecretsMenu: secretsChat.openMenu,
    toggleSecret: secretsChat.toggle,
    manifestServers: e.manifestServers,
    manifestTools: e.manifestTools,
    loadManifestServers: tools.loadManifestServers,
    showComposerPlus: e.showComposerPlus,
    composerPlusRef: e.composerPlusRef,
    messageSearch: search.messageSearch,
    messageSearchActive: search.messageSearchActive,
    messageSearchQ: search.messageSearchQ,
    messageSearchCount,
    showChatMenu: e.showChatMenu,
    availableModels: e.availableModels,
    selectedModel: e.selectedModel,
    activeModelIds: e.activeModelIds,
    llmHealth: e.llmHealth,
    isLoadingModel: e.isLoadingModel,
    showModelManager: e.showModelManager,
    modelLoadPct: models.modelLoadPct,
    modelLoadStage: models.modelLoadStage,
    modelLoadingId: models.modelLoadingId,
    showModelProps: e.showModelProps,
    modelPropsData: e.modelPropsData,
    modelPropsLoading: e.modelPropsLoading,
    fetchModelProps: models.fetchModelProps,
    fmtPropVal: models.fmtPropVal,
    modelsLoading: models.modelsLoading,
    modelsError: models.modelsError,
    toggleModelMenu: models.toggleModelMenu,
    onModelMenuKeydown: models.onModelMenuKeydown,
    selectedConnector: e.selectedConnector,
    pickerConnectors: models.pickerConnectors,
    pickerConnModels: models.pickerConnModels,
    pickerConnLoading: models.pickerConnLoading,
    pickerConnFree: models.pickerConnFree,
    pickerConnState: models.pickerConnState,
    visionModels: models.visionModels,
    retryConnModels: models.retryConnModels,
    isConnModelLoaded: models.isConnModelLoaded,
    toggleConnModel: models.toggleConnModel,
    selectedModelLabel: models.selectedModelLabel,
    builtinAllowed: models.builtinAllowed,
    canManageModels: models.canManageModels,
    noEngineAllowed: models.noEngineAllowed,
    builtinEngine: models.builtinEngine,
    builtinLoading: models.builtinLoading,
    selectedEngineMeta: e.selectedEngineMeta,
    pickLocalModel: models.pickLocalModel,
    pickConnectorModel: models.pickConnectorModel,
    loadMcpUserCategories: tools.loadMcpUserCategories,
    mcpCategoryBgClass: formats.mcpCategoryBgClass,
    mcpCategoryToggleClass: formats.mcpCategoryToggleClass,
    showSamplingPanel: samplingRef["showSamplingPanel"],
    samplingOverride: samplingRef["samplingOverride"],
    thinkingEnabled: samplingRef["thinkingEnabled"],
    clampThinkingBudget: samplingRef["clampThinkingBudget"],
    effectiveParamsData: samplingRef["effectiveParamsData"],
    effectiveParamsLoading: samplingRef["effectiveParamsLoading"],
    ignoredByEngine: samplingRef["ignoredByEngine"],
    isIgnoredByEngine: samplingRef["isIgnoredByEngine"],
    ignoreReason: samplingRef["ignoreReason"],
    lengthMode: samplingRef["lengthMode"],
    chooseLengthMode: samplingRef["chooseLengthMode"],
    windowPlace: samplingRef["windowPlace"],
    openSamplingPanel: samplingRef["openSamplingPanel"],
    closeSamplingPanel: samplingRef["closeSamplingPanel"],
    loadEffectiveParams: samplingRef["loadEffectiveParams"],
    resetSamplingOverride: samplingRef["resetSamplingOverride"],
    resetKey: samplingRef["resetKey"],
    resetModel: samplingRef["resetModel"],
    reasoningEffortValues: samplingRef["reasoningEffortValues"],
    showReasoningEffortMenu: samplingRef["showReasoningEffortMenu"],
    toggleReasoningEffortMenu: samplingRef["toggleReasoningEffortMenu"],
    pickReasoningEffort: samplingRef["pickReasoningEffort"],
    visibleMessages: scrollWindow.visibleMessages,
    vsTopPad: scrollWindow.vsTopPad,
    vsBotPad: scrollWindow.vsBotPad,
    vsFlashIdx: scrollWindow.vsFlashIdx,
    onChatScroll: scrollWindow.onChatScroll,
    lastAssistantIdx: scrollWindow.lastAssistantIdx,
    scrollToMessage: scrollWindow.scrollToMessage,
    togglePanel,
    activeRunIds: e.activeRunIds,
    refreshActiveRuns: runs.refreshActiveRuns,
    attachRun: runs.attachRun,
    showMentionDropdown: composer.showMentionDropdown,
    mentionQuery: composer.mentionQuery,
    mentionFiles: composer.mentionFiles,
    mentionIndex: composer.mentionIndex,
    mentionRecentCount: composer.mentionRecentCount,
    isMentionLoading: composer.isMentionLoading,
    mentionHasMore: composer.mentionHasMore,
    loadMoreMentionFiles: composer.loadMoreMentionFiles,
    onMentionScroll: composer.onMentionScroll,
    closeMentionDropdown: composer.closeMentionDropdown,
    selectMention: composer.selectMention,
    // The open questionnaire comes before the composer, unless a "/" or "@" menu awaits the key.
    handleInputKeydown: (ev: KeyboardEvent) => {
      if (!questionnaire.askUserKeydown(ev)) composer.handleInputKeydown(ev);
    },
    handleInputInput: composer.handleInputInput,
    mentionIconClass: composer.mentionIconClass,
    mentionFilenameOf: composer.mentionFilenameOf,
    mentionDirOf: composer.mentionDirOf,
    showSlash: composer.showSlash,
    slashLevel: composer.slashLevel,
    slashList: composer.slashList,
    slashIdx: composer.slashIdx,
    slashRaw: composer.slashRaw,
    pinnedSkills: composer.pinnedSkills,
    selectSlash: composer.selectSlash,
    removePinnedSkill: composer.removePinnedSkill,
    slashDismiss: composer.slashDismiss,
    slashSetIdx: composer.slashSetIdx,
    slashCmdOk: composer.slashCmdOk,
    slashRowKey: composer.slashRowKey,
    slashRowTitle: composer.slashRowTitle,
    promptPreview: composer.promptPreview,
    slashHeaderIcon: composer.slashHeaderIcon,
    slashHeaderLabel: composer.slashHeaderLabel,
    slashHeaderCmd: composer.slashHeaderCmd,
    templatesAll: composer.templatesAll,
    catalogueSkills: composer.catalogueSkills,
    cataloguePrompts: composer.cataloguePrompts,
    preloadCatalogue: composer.preloadCatalogue,
    openTemplate: composer.openTemplate,
    templateFill: composer.templateFill,
    submitTemplateFill: composer.submitTemplateFill,
    cancelTemplateFill: composer.cancelTemplateFill,
    templateFillKeydown: composer.templateFillKeydown,
    templateVarsLabel: composer.templateVarsLabel,
    planMode: e.planMode,
    setPlanMode: tools.setPlanMode,
    askUserPanel: e.askUserPanel,
    askUserCurrent: questionnaire.askUserCurrent,
    isAskOptionOn: questionnaire.isAskOptionOn,
    toggleAskOption: questionnaire.toggleAskOption,
    askUserPrev: questionnaire.askUserPrev,
    askUserKeydown: questionnaire.askUserKeydown,
    askUserAnswered: questionnaire.askUserAnswered,
    reopenAskUser: questionnaire.reopenAskUser,
    askUserNext: questionnaire.askUserNext,
    dismissAskUser: questionnaire.dismissAskUser,
    submitAskUser: questionnaire.submitAskUser,
    openAssistant: send.openAssistant,
    launchAssistant: send.launchAssistant,
    launchAssistantForm: send.launchAssistantForm,
    assistantForm: e.assistantForm,
    renderMarkdown: chatRender.renderMarkdown,
    renderMarkdownHighlight: chatRender.renderMarkdownHighlight,
    handleMarkdownClick: chatRender.handleMarkdownClick,
    renderMarkdownLive: chatRender.renderMarkdownLive,
    loadChatsList: history.loadChatsList,
    loadAvailableModels: models.loadAvailableModels,
    startNewChat: history.startNewChat,
    loadChat: history.loadChat,
    activeToolCats: tools.activeToolCats,
    applyChatTools: tools.applyChatTools,
    defaultToolKeys: tools.defaultToolKeys,
    excludedTools: e.excludedTools,
    openToolCats: e.openToolCats,
    isToolOn: tools.isToolOn,
    toggleTool: tools.toggleTool,
    setToolOn: tools.setToolOn,
    resetCatTools: tools.resetCatTools,
    catToolsCount: tools.catToolsCount,
    toggleToolCatOpen: tools.toggleToolCatOpen,
    toolInfo: e.toolInfo,
    openToolInfo: tools.openToolInfo,
    closeToolInfo: tools.closeToolInfo,
    loadLlmModel: models.loadLlmModel,
    unloadLlmModel: models.unloadLlmModel,
    toggleLlmModel: models.toggleLlmModel,
    isModelLoaded: models.isModelLoaded,
    isModelFailed: models.isModelFailed,
    kvColor: models.kvColor,
    kvTextClass: models.kvTextClass,
    kvDimClass: models.kvDimClass,
    kvBarClass: models.kvBarClass,
    archiveChat: history.archiveChat,
    renameChat: history.renameChat,
    deleteChat: history.deleteChat,
    chatSelectMode: history.chatSelectMode,
    chatSelected: history.chatSelected,
    toggleChatSelectMode: history.toggleChatSelectMode,
    toggleChatSelect: history.toggleChatSelect,
    bulkArchiveChats: history.bulkArchiveChats,
    bulkDeleteChats: history.bulkDeleteChats,
    startEditMessage: edition.startEditMessage,
    cancelEditMessage: edition.cancelEditMessage,
    submitEditMessage: edition.submitEditMessage,
    stopGeneration: generation.stopGeneration,
    continueGeneration: generation.continueGeneration,
    respondNow: generation.respondNow,
    generateResponse: generation.generateResponse,
    retryGeneration: generation.retryGeneration,
    resumeAfterError: generation.resumeAfterError,
    handleStreamEvent: streamView.handleStreamEvent,
    sendMessage: send.sendMessage,
    copyAssistantMessage: send.copyAssistantMessage,
    getToolPillsFor: formats.getToolPillsFor,
    segGroupsFor: segments.segGroupsFor,
    pipelineFor: segments.pipelineFor,
    toggleToolDetail: segments.toggleToolDetail,
    liveGen: e.liveGen,
    fmtTokens: formats.fmtTokens,
    cancelTaskRun: segments.cancelTaskRun,
    taskModal: e.taskModal,
    taskModalStep: e.taskModalStep,
    openTaskModal: segments.openTaskModal,
    closeTaskModal: segments.closeTaskModal,
    taskModalRun: segments.taskModalRun,
    statusPhase: formats.statusPhase,
    toolKeyArg: formats.toolKeyArg,
    fmtKvCache: formats.fmtKvCache,
    metricsTooltip: formats.metricsTooltip,
    thinkingTokensOf: formats.thinkingTokensOf,
    cachePctOf: formats.cachePctOf,
    cacheTitle: formats.cacheTitle,
    fmtThinkingTokens: formats.fmtThinkingTokens,
    fmtElapsed,
    fmtElapsedMs,
    fmtToolMs: formats.fmtToolMs,
    fmtThinkingMeta: formats.fmtThinkingMeta,
    editingChatTitle: e.editingChatTitle,
    chatTitleDraft: e.chatTitleDraft,
    startChatTitleEdit,
    commitChatTitleEdit,
    cancelChatTitleEdit,
    scrollToBottom: render.scrollToBottom,
    autoResize: chatRender.autoResize,
    composerPlaceholder,
    exportChatAs: chatRender.exportChatAs,
    showExportFormatMenu: chatRender.showExportFormatMenu,
    triggerFileUpload: repo.triggerFileUpload,
    handleFileUpload: repo.handleFileUpload,
    removeAttachedFile: repo.removeAttachedFile,
    chatDragOver: repo.chatDragOver,
    handleChatDragEnter: repo.handleChatDragEnter,
    handleChatDragOver: repo.handleChatDragOver,
    handleChatDragLeave: repo.handleChatDragLeave,
    handleChatDrop: repo.handleChatDrop,
    connectSystemEvents: sse.connectSystemEvents,
    disconnectSystemEvents: sse.disconnectSystemEvents,
    resetOnLogout,
    webShotPrev: captures.webShotPrev,
    webShotNext: captures.webShotNext,
    webShotToggleExpand: captures.webShotToggleExpand,
    webShotGoto: captures.webShotGoto,
    voiceState: v.voiceState,
    voiceLevel: v.voiceLevel,
    voiceBusy: v.voiceBusy,
    voiceReading: v.voiceReading,
    voiceReadingIdx: v.voiceReadingIdx,
    voiceCanDictate: v.voiceCanDictate,
    voiceCanRead: v.voiceCanRead,
    toggleDictation: v.toggleDictation,
    cancelVoice: v.cancelVoice,
    voiceEscape: v.voiceEscape,
    speakMessage: v.speakMessage,
    stopSpeaking: v.stopSpeaking,
    setMsgUi: render.setMsgUi,
    imageVariants: send.imageVariants,
    runImageSlash: send.runImageSlash,
    imagePromptFor: send.imagePromptFor,
    imageRequestFor: send.imageRequestFor,
    diffFilesFor: filesCard.diffFilesFor,
    hasDiffFiles: filesCard.hasDiffFiles,
    isDiffEditorEnabled: filesCard.isDiffEditorEnabled,
    onDiffRowClick: filesCard.onDiffRowClick,
    downloadOneFile: filesCard.downloadOneFile,
    downloadAllFilesAsZip: filesCard.downloadAllFilesAsZip,
    effectLinesFor: memoryCards.effectLinesFor,
    effectIsOpen: memoryCards.effectIsOpen,
    effectDetail: memoryCards.effectDetail,
    toggleEffect: memoryCards.toggleEffect,
    undoMemoryEffect: memoryCards.undoMemoryEffect,
    manageMemory: memoryCards.manageMemory,
  };
}
