// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/history/history.ts — saved chats: list, new chat, loading (load and session tokens, guarded preview shown first), optimistic archive and rename, undoable delete, bulk actions. */
import { schemaErreurTour, schemaMetaOutils, schemaResumeReveil } from "@elpis/contracts";
import type { MetaOutils } from "@elpis/contracts";
import type { Ref } from "vue";
import { z } from "zod";

import { copyImageFields } from "../../images/formats.ts";
import { readTaskSummary } from "../tools/task-summary.ts";
import { parseToolHistorySegments } from "../tools/segments.ts";
import {
  failedChat,
  openingChat,
  pendingDeletes,
  keptChat,
  keepChat,
  forgetChat,
  forgetPreload,
  resumePreload,
  chatUrl,
} from "./opening";
import type { SearchVueApi } from "./search";
import type { HttpClient } from "../../../platform/http/client";
import { failureMessage, reportFailure } from "../../../platform/http/result";
import type { ApiResult } from "../../../platform/http/result";
import { t } from "../../../platform/i18n";
import { safely, safelyOrWarn, log } from "../../../platform/log";
import { captureSession } from "../../auth/session-guard";
import { toggleItem } from "../../../utils/pure-utils";

export interface SavedChat {
  id: string;
  title: string;
  [key: string]: unknown;
}

export type HistoryMessage = Record<string, unknown>;

export interface HistoryRefs {
  messages: Ref<readonly HistoryMessage[]>;
  currentChatId: Ref<string | null>;
  currentChatTitle: Ref<string>;
  currentView: Ref<string>;
  isStreaming: Ref<boolean>;
  isUserScrolling: Ref<boolean>;
  chats: Ref<SavedChat[]>;
  inputRef: Ref<HTMLTextAreaElement | null>;
  attachedFiles?: Ref<unknown[]>;
  user?: Ref<unknown>;
  chatProject?: Ref<string | null> | undefined;
}

interface ToastOptions {
  duration?: number;
  actionLabel?: string;
  onAction?: () => void;
  onExpire?: () => void | Promise<void>;
}

interface CtxHistory {
  http: HttpClient;
  showToast(message: string, type?: string, options?: ToastOptions): void;
  openConfirm(
    title: string,
    text?: string,
    danger?: boolean,
    label?: string,
    cancel?: string,
    later?: Promise<string>,
  ): Promise<boolean>;
  openPrompt(title: string, value?: string): Promise<string | null>;
  showSidebar: Ref<boolean>;
  clearSavedSession?: () => void;
  announce?: (message: string) => void;
}

interface RunStatus {
  generation_running?: boolean;
  resumable?: boolean;
  run_id?: string;
}

type Callback = (...args: never[]) => unknown;

interface LoadOptions {
  /** Reads the chat shown again. */
  readonly force?: boolean;
  readonly noAttach?: boolean;
  /** Thread shown from the snapshot of the tab: left when the chat is gone. After a turn it stays, it may hold a reply that was not saved. */
  readonly resumed?: boolean;
}

export interface HistoryDeps {
  detachFromStream(): void;
  /** The composer is about to be emptied for another chat. */
  leaveComposer?: Callback;
  /** This chat no longer exists: what the server did not take of it goes to the next blank page. */
  chatGone?: (id: string) => void;
  stopRunForChat?: ((id: string) => unknown) | null;
  attachRun?: (id: string, status: RunStatus) => unknown;
  followRun?: (id: string, opts: { silent: boolean }) => unknown;
  _parseFileBlocks(content: unknown): { files?: unknown; displayContent?: unknown };
  /** A thread was read from the server, or a new one starts. */
  threadRead?: (id: string, messages: readonly HistoryMessage[]) => void;
  scrollToBottom(force?: boolean): void;
  settleScrollBottom?: () => void;
  _revokeAllWebShotBlobs(): void;
  _vsReset(): void;
  _vsInitTail(n: number): void;
  clearChartInstances?: Callback;
  resetDiffCardState?: Callback;
  resetMessageSearch?: Callback;
  cancelEditMessage?: Callback;
  setTodoList?: (tasks: readonly unknown[]) => void;
  applyChatTools?: (tools: unknown) => void;
  defaultToolKeys?: () => unknown;
  resetSlash?: Callback;
  applyChatPlanMode?: (active: unknown) => void;
  applyChatApprovals?: (mode: unknown, grants: unknown) => void;
  /** Secrets attached to the loaded chat (`secrets`: ids), or none for a new chat. */
  applyChatSecrets?: (ids: unknown, chatId: string) => void;
  applyChatCtxUsage?: (usage: unknown, id: string) => void;
  clearPinnedSkills?: Callback;
  resetAskUser?: Callback;
  closeTaskModal?: Callback;
  countActiveJobs?: (chatIds: readonly string[]) => Promise<number>;
  [key: string]: unknown;
}

interface ChatHistoryApi {
  loadChatsList(): Promise<void>;
  startNewChat(): Promise<void>;
  leaveDeletedChats(ids?: readonly string[]): void;
  loadChat(id: string, opts?: LoadOptions): Promise<void>;
  archiveChat(id: string): Promise<void>;
  isArchived(id: string | null): boolean;
  restoreChat(id: string): Promise<void>;
  renameChat(id: string, previous: string): Promise<void>;
  _doRenameChat(id: string, title: string): Promise<boolean>;
  deleteChat(id: string): Promise<void>;
  chatSelectMode: Ref<boolean>;
  chatSelected: Ref<string[]>;
  toggleChatSelectMode(): void;
  toggleChatSelect(id: string): void;
  bulkArchiveChats(): Promise<void>;
  bulkDeleteChats(): Promise<void>;
}

// `globalThis` rather than `window`: the module also loads in Node (legacy script harness).
const globals = (): Partial<Pick<Window, "innerWidth" | "addEventListener">> => globalThis;
/** Wait after which the delete confirms without the background-task count (it stops them anyway). */
export const TASKS_DELAY_MS = 3000;
// One unload listener per page, whatever the number of history instances created.
let unloadListening = false;
/** Window where the sidebar is a drawer over the page. */
export const isNarrow = (): boolean => (globals().innerWidth ?? 1024) < 1024;

function callSafe(f: Callback | null | undefined): void {
  if (typeof f !== "function") return;
  safely("[chat] sub-module reset failed", () => (f as () => unknown)());
}

function isRecord(x: unknown): x is HistoryMessage {
  return !!x && typeof x === "object";
}

/** Persisted multimodal content → text and images, as on send. */
function contentAndImages(m: HistoryMessage): { content: unknown; images: unknown[] | null } {
  let images = Array.isArray(m.images) && m.images.length ? (m.images as unknown[]) : null;
  const raw = m.content;
  if (!Array.isArray(raw)) return { content: raw, images };
  if (!images) {
    const extracted = raw
      .filter(
        (p): p is { image_url: { url: string } } =>
          isRecord(p) && p.type === "image_url" && isRecord(p.image_url) && !!p.image_url.url,
      )
      .map((p) => ({ dataUrl: p.image_url.url }));
    if (extracted.length) images = extracted;
  }
  const textPart: unknown = raw.find((p) => isRecord(p) && p.type === "text");
  const content = isRecord(textPart) && typeof textPart.text === "string" ? textPart.text : "";
  return { content, images };
}

/** "Context compression" pseudo-steps of a turn, put back after the calls of the round they happened in. */
function placeCompactions(msg: HistoryMessage, compactions: readonly unknown[]): void {
  const steps = [...((msg.toolSteps as HistoryMessage[] | undefined) ?? [])];
  const segments = Array.isArray(msg.segTexts) && msg.segTexts.length ? msg.segTexts : [""];
  for (const c of compactions) {
    if (!isRecord(c)) continue;
    const r = Number(c.round) || 0;
    const pos = steps.findIndex(
      (s) => s._kind !== "compression" && typeof s.round === "number" && s.round >= r,
    );
    const at = pos < 0 ? steps.length : pos;
    const prev = steps[at - 1];
    const before = Number(c.tokens_before) || 0;
    steps.splice(at, 0, {
      _kind: "compression",
      name: "context_compress",
      status: "done",
      seg: prev ? (prev.seg as number) || 0 : 0,
      path: c.path || "",
      reason: c.reason || "",
      threshold: c.threshold || 0,
      ctx_size: c.ctx_size || 0,
      args: null,
      result: null,
      stats: { ...c, ratio: before ? (Number(c.tokens_after) || 0) / before : 0 },
    });
  }
  msg.toolSteps = steps;
  if (!(Array.isArray(msg.segTexts) && msg.segTexts.length)) msg.segTexts = segments;
}

/** Browser captures restored from `tool_meta`: the image is re-read from the server (it may have expired). */
export function restoredCaptures(steps: readonly HistoryMessage[], meta: MetaOutils): HistoryMessage[] {
  const out: HistoryMessage[] = [];
  steps.forEach((st, i) => {
    const m = typeof st.callId === "string" ? meta.steps[st.callId] : undefined;
    if (!m?.shot) return;
    out.push({
      blobUrl: null,
      serverUrl: m.shot,
      tool: st.name,
      stepIdx: i,
      step: m.shot_step ?? out.length + 1,
      pending: false,
    });
  });
  return out;
}

/** Persisted messages → displayed messages, frozen (Vue does not make them reactive; `_patch` replaces the object at its index). */
export function buildMessages(
  raws: readonly HistoryMessage[],
  parseFileBlocks: HistoryDeps["_parseFileBlocks"],
): HistoryMessage[] {
  let prevHistory: unknown = null;
  return raws.map((m) => {
    const { content, images } = contentAndImages(m);
    const fileParts = m.role === "user" ? parseFileBlocks(content) : {};
    const msg: HistoryMessage = {
      role: m.role,
      content,
      metrics: m.metrics,
      isError: m.isError,
      thinking: m.role === "assistant" && typeof m.thinking === "string" ? m.thinking : "",
      thinkingOpen: false,
      files: fileParts.files,
      displayContent: fileParts.displayContent,
    };
    if (images && images.length) msg.images = images;
    if (m.role === "user" && m.origin === "job_wake") {
      msg.origin = "job_wake";
      const wake = schemaResumeReveil.safeParse(m.wake);
      if (wake.success) msg.wake = wake.data;
    }
    if (m.role === "notice") {
      msg.kind = m.kind || "compaction";
      msg.ts = m.ts || null;
      msg.tokens_after = m.tokens_after || null;
      msg.summary = m.summary || "";
    }
    if (m.tool_history) msg.tool_history = m.tool_history;
    if (m.tool_history_delta) msg.tool_history_delta = true;
    if (m.role === "assistant" && typeof m.reasoning_content === "string" && m.reasoning_content)
      msg.reasoning_content = m.reasoning_content;
    const read = m.role === "assistant" && m.tool_meta ? schemaMetaOutils.safeParse(m.tool_meta) : null;
    const meta = read?.success ? read.data : null;
    if (meta) {
      msg.tool_meta = meta;
      msg.thinking = meta.tail?.think ?? "";
      if (typeof meta.tail?.think_ms === "number") msg._thinkingMs = meta.tail.think_ms;
    }
    if (m.role === "assistant" && Array.isArray(m.tool_history) && m.tool_history.length) {
      const segs = parseToolHistorySegments(m.tool_history, {
        prevHistory,
        delta: !!m.tool_history_delta,
        finalContent: (typeof content === "string" ? content : "") || "",
        meta,
      });
      if (segs && segs.toolSteps.length) {
        msg.toolSteps = segs.toolSteps;
        msg.segTexts = segs.segTexts;
        const captures = meta ? restoredCaptures(segs.toolSteps as unknown as HistoryMessage[], meta) : [];
        if (captures.length) {
          msg.webScreenshots = captures;
          msg.webScreenshotIdx = null;
          msg.webScreenshotExpanded = false;
        }
      }
      prevHistory = m.tool_history;
    }
    if (m.isTruncated) msg.isTruncated = m.isTruncated;
    if (m.toolLoopTruncated) msg.toolLoopTruncated = m.toolLoopTruncated;
    if (m.toolLoopStats) msg.toolLoopStats = m.toolLoopStats;
    if (m.thinkingTruncated && m.resume_thinking) {
      msg.thinking = msg.thinking || m.resume_thinking;
      msg.resume_thinking = m.resume_thinking;
      msg.thinkingTruncated = true;
    }
    if (Array.isArray(m.task_runs) && m.task_runs.length) {
      msg.taskRuns = m.task_runs.filter(isRecord).map((r) => {
        const { harness, ...rest } = r;
        const report = readTaskSummary(harness);
        // `tokens`: context in use alone; consumption (input/output/cache/think_tokens) stays as recorded.
        return {
          ...rest,
          ...(report ? { harness: report } : {}),
          ...(Number(r.context_tokens) > 0 ? { tokens: Number(r.context_tokens) } : {}),
        };
      });
    }
    if (m.errorMessage) msg.errorMessage = m.errorMessage;
    const turnError = m.role === "assistant" && m.error ? schemaErreurTour.safeParse(m.error) : null;
    if (turnError?.success) {
      msg.isError = true;
      msg.errorMessage = turnError.data.text;
      msg.errorDetail = turnError.data.detail;
      msg.errorKind = turnError.data.kind;
    }
    if (Array.isArray(m.files_changed) && m.files_changed.length) msg.files_changed = m.files_changed;
    if (Array.isArray(m.run_ids) && m.run_ids.length) msg.run_ids = m.run_ids;
    if (m.role === "assistant" && Array.isArray(m.compactions) && m.compactions.length) {
      msg.compactions = m.compactions;
      placeCompactions(msg, m.compactions);
    }
    if (m.pruned) msg.pruned = m.pruned;
    copyImageFields(m, msg);
    return Object.freeze(msg);
  });
}

/** Tolerant JSON body: an object or nothing (the list and bulk actions read field by field). */
const schemaBody = z.unknown();

function objectOrEmpty(body: unknown): Record<string, unknown> {
  return isRecord(body) ? body : {};
}

/** Chats of a reply, without those whose deletion waits for its undo toast. */
export function chatsOf(body: unknown): SavedChat[] {
  const { items } = objectOrEmpty(body);
  return Array.isArray(items) ? (items as SavedChat[]).filter((c) => !pendingDeletes.has(String(c.id))) : [];
}

function parseObject(text: string): Record<string, unknown> {
  const body: unknown = JSON.parse(text);
  return isRecord(body) ? body : {};
}

/** Same contract as the former `setupChatHistory(vue, refs, ctx, deps)` in chat/_history.js. */
export function createChatHistory(
  vue: SearchVueApi,
  refs: HistoryRefs,
  ctx: CtxHistory,
  deps: HistoryDeps,
): ChatHistoryApi {
  const { ref, nextTick } = vue;
  const {
    messages,
    currentChatId,
    currentChatTitle,
    currentView,
    isStreaming,
    isUserScrolling,
    chats,
    inputRef,
  } = refs;
  const user = refs.user ?? { value: null };
  const { http, showToast, openConfirm, openPrompt, showSidebar } = ctx;

  // Attachments, pinned skills, edit, menus and questionnaire do not follow into another chat; re-reading the same one keeps the message being written and the answers in progress.
  function resetComposer(sameChat: boolean): void {
    callSafe(deps.cancelEditMessage);
    callSafe(deps.closeTaskModal);
    if (sameChat) return;
    callSafe(deps.leaveComposer);
    if (refs.attachedFiles) refs.attachedFiles.value = [];
    callSafe(deps.resetSlash);
    callSafe(deps.clearPinnedSkills);
    callSafe(deps.resetAskUser);
  }

  function clearRender(): void {
    deps._revokeAllWebShotBlobs();
    deps._vsReset();
    callSafe(deps.clearChartInstances);
    callSafe(deps.resetDiffCardState);
    callSafe(deps.resetMessageSearch);
  }

  // One notice while the list could not be read (run polling calls it often).
  let listReported = false;
  function reportListUnreadable(r: ApiResult<unknown>): void {
    if (listReported) return;
    const message = failureMessage(r, t("chat:history.list_update_failed"));
    if (message === null) return;
    listReported = true;
    showToast(message, "error");
  }

  async function loadChatsList(): Promise<void> {
    const r = await http.get("/api/saved/chats?archived=0", schemaBody);
    if (r.type !== "ok") {
      if (r.type !== "stale" && r.type !== "aborted") reportListUnreadable(r);
      return;
    }
    listReported = false;
    const active = chatsOf(r.value);
    const ids = new Set(active.map((c) => c.id));
    // The archived chats found by a search or opened stay known.
    chats.value = [...active, ...chats.value.filter((c) => c.archived && !ids.has(c.id))];
    if (currentChatId.value) {
      const cur = chats.value.find((c) => c.id === currentChatId.value);
      if (cur) {
        currentChatTitle.value = cur.title;
        if (refs.chatProject)
          refs.chatProject.value = typeof cur.project_id === "string" ? cur.project_id : null;
      }
    }
  }

  // Load token: only the last requested load (or a "New chat") writes.
  let sequence = 0;
  // Thread set by the last read: if it changed since (send, edit, stream), its guarded read is no longer valid.
  let shown: { id: string; n: number; last: HistoryMessage | undefined } | null = null;
  // Chat shown from its guarded read, with the token of its server re-read, until that succeeds.
  let toReread: { id: string; seq: number } | null = null;
  vue.watch(
    () => user.value,
    (u) => {
      if (!u) forgetChat();
    },
  );

  function leaveThread(): void {
    const a = shown;
    const list = messages.value;
    if (a && (isStreaming.value || list.length !== a.n || list[a.n - 1] !== a.last)) forgetChat(a.id);
  }

  // A new chat has no project: the user picks one.
  async function startNewChat(): Promise<void> {
    if (refs.chatProject) refs.chatProject.value = null;
    currentView.value = "chat";
    sequence++;
    openingChat.value = null;
    failedChat.value = null;
    forgetPreload();
    leaveThread();
    shown = null;
    toReread = null;
    deps.detachFromStream();
    clearRender();
    resetComposer(false);
    messages.value = [];
    currentChatId.value = null;
    currentChatTitle.value = "";
    deps.setTodoList?.([]);
    deps.applyChatTools?.(typeof deps.defaultToolKeys === "function" ? deps.defaultToolKeys() : []);
    deps.applyChatPlanMode?.(false);
    deps.applyChatApprovals?.(null, null);
    deps.applyChatSecrets?.(null, "");
    // Last: a message given back turns on the tools that open its files.
    deps.threadRead?.("", []);
    isUserScrolling.value = false;
    safely("[chat] saved session not cleared", () => ctx.clearSavedSession?.());
    if (isNarrow()) showSidebar.value = false;
    void nextTick(() => inputRef.value?.focus());
  }

  function probeRun(id: string, seq: number, opts: { noAttach?: boolean } | undefined): void {
    void http.get("/api/chat/" + encodeURIComponent(id) + "/generation-status", schemaBody).then((r) => {
      const d = r.type === "ok" ? r.value : null;
      if (seq !== sequence || !isRecord(d)) return;
      const status = d as RunStatus;
      if (!status.generation_running || currentChatId.value !== id || isStreaming.value) return;
      safelyOrWarn("[chat] run follow failed", () => {
        if (status.resumable && status.run_id && !opts?.noAttach && typeof deps.attachRun === "function")
          deps.attachRun(id, status);
        else if (deps.followRun) deps.followRun(id, { silent: true });
      });
    });
  }

  /** Sets a loaded chat (server reply or guarded read); `replace` clears the render first. */
  function apply(id: string, d: Record<string, unknown>, replace: boolean): void {
    toReread = null;
    if (replace) {
      deps.detachFromStream();
      clearRender();
    }
    currentChatId.value = d.id as string;
    currentChatTitle.value = d.title as string;
    if (d.archived && !chats.value.some((c) => c.id === d.id)) {
      const { title, updated_at, archived, project_id } = d as SavedChat;
      chats.value.push({ id, title, updated_at, archived, project_id });
    }
    if (refs.chatProject) refs.chatProject.value = typeof d.project_id === "string" ? d.project_id : null;
    if (deps.setTodoList) {
      const todos = Array.isArray(d.todos) ? d.todos : [];
      const open = todos.some(
        (task) => isRecord(task) && task.status !== "completed" && task.status !== "cancelled",
      );
      deps.setTodoList(open ? todos : []);
    }
    deps.applyChatTools?.(d.tools);
    deps.applyChatPlanMode?.(d.plan_mode);
    deps.applyChatApprovals?.(d.approval_mode, d.approval_grants);
    deps.applyChatSecrets?.(d.secrets, d.id as string);
    const raws = (Array.isArray(d.messages) ? d.messages : []).filter(
      (m): m is HistoryMessage => isRecord(m) && m.role !== "system",
    );
    const built = buildMessages(raws, deps._parseFileBlocks);
    // Window set before the assignment: the first computation of visible rows is already right.
    deps._vsInitTail(built.length);
    messages.value = built;
    shown = { id, n: built.length, last: built[built.length - 1] };
    deps.threadRead?.(id, raws);
    deps.applyChatCtxUsage?.(d.ctx_usage, d.id as string);
    if (isNarrow()) showSidebar.value = false;
    isUserScrolling.value = false;
    void nextTick(() => {
      deps.scrollToBottom(true);
      deps.settleScrollBottom?.();
    });
  }

  // Last modification date the list knows, or null.
  function listUpdatedAt(id: string): number | null {
    const updated = Number(chats.value.find((c) => String(c.id) === id)?.updated_at);
    return Number.isFinite(updated) ? updated : null;
  }

  /** Opens a chat; `force` reads the one on screen again, without leaving the current view. */
  async function loadChat(id: string, opts?: LoadOptions): Promise<void> {
    if (!opts?.force) currentView.value = "chat";
    if (currentChatId.value === id && !opts?.force) {
      // Back on a preview whose re-read was overtaken (another chat opened): it is re-read.
      if (toReread?.id === id && toReread.seq !== sequence) return loadChat(id, { ...opts, force: true });
      if (openingChat.value !== null) {
        sequence++;
        openingChat.value = null;
      }
      return;
    }
    failedChat.value = null;
    if (pendingDeletes.has(id)) {
      showToast(t("chat:history.not_found"), "error");
      return;
    }
    const seq = ++sequence;
    const generation = http.session.generation;
    const sessionLive = captureSession(http.session);
    const stale = (): boolean => seq !== sequence || !sessionLive();
    const sameChat = currentChatId.value === id;
    if (!sameChat) leaveThread();
    // Guarded read: the thread shows at once, the server reply replaces it only if it changed.
    const preview = sameChat ? null : keptChat(id, generation, listUpdatedAt(id));
    openingChat.value = sameChat || preview !== null ? null : id;
    deps.detachFromStream();
    if (sameChat) clearRender();
    resetComposer(sameChat);
    try {
      if (preview !== null) {
        apply(id, parseObject(preview), true);
        toReread = { id, seq };
      }
      const r = await (resumePreload(id, generation) ?? http.text(chatUrl(id)));
      if (stale()) return;
      if (r.type === "ok") {
        const text = r.value;
        if (text !== preview) {
          // A send started from the thread on screen keeps it: the chat is re-read on the next return.
          if ((sameChat || preview !== null) && isStreaming.value) {
            forgetChat(id);
            return;
          }
          const d = parseObject(text);
          apply(id, d, !sameChat);
          keepChat(id, generation, text, Number(d.updated_at));
        }
        probeRun(id, seq, opts);
      } else if (r.type === "rejected" && r.status === 404) {
        forgetChat(id);
        chats.value = chats.value.filter((c) => String(c.id) !== id);
        deps.chatGone?.(id);
        showToast(t("chat:history.not_found"), "error");
        if (preview !== null || opts?.resumed) leaveDeletedChats([id]);
        void loadChatsList();
      } else {
        failedChat.value = id;
        reportFailure(showToast, r, t("chat:history.load_failed"), {
          network: t("chat:history.load_network"),
        });
      }
    } catch {
      if (stale()) return;
      showToast(t("chat:history.unreadable"), "error");
    } finally {
      if (seq === sequence) openingChat.value = null;
      if (toReread?.seq === seq && !stale()) toReread = null;
    }
  }

  /** Unarchives after "Undo": the row comes back, or the list is reloaded on a refusal; nothing under another session than the archiving one. */
  async function unarchive(
    ids: readonly string[],
    restore: () => void,
    sessionAlive: () => boolean,
  ): Promise<void> {
    if (!sessionAlive()) return;
    const replies = await Promise.all(ids.map((i) => http.post("/api/saved/chats/" + i + "/unarchive")));
    if (!sessionAlive()) return;
    if (replies.every((r) => r.type === "ok")) {
      restore();
      showToast(t("chat:history.restored", { count: ids.length }));
    } else {
      void loadChatsList();
      const failure = replies.find((r) => r.type !== "ok");
      reportFailure(showToast, failure ?? { type: "network", reason: "" }, t("chat:history.restore_failed"), {
        unconfirmed: t("chat:history.restore_unconfirmed"),
      });
    }
  }

  // Reversible and optimistic: the row leaves at once, "Undo" reverts it, a server refusal puts it back.
  async function archiveChat(id: string): Promise<void> {
    if (!id) return;
    const sessionAlive = captureSession(http.session);
    const idStr = String(id);
    const idx = chats.value.findIndex((c) => String(c.id) === idStr);
    const removed = idx >= 0 ? (chats.value[idx] as SavedChat) : null;
    const restore = (): void => {
      if (!removed) return;
      // A search may have found it again since, among the archives.
      const others = chats.value.filter((c) => String(c.id) !== idStr);
      chats.value = others.toSpliced(idx, 0, removed);
    };
    const wasCurrent = String(currentChatId.value) === idStr;
    const sent = http.post("/api/saved/chats/" + id + "/archive");
    // A new array: a search under way asks again instead of bringing the chat back.
    if (removed) chats.value = chats.value.filter((c) => c !== removed);
    if (wasCurrent) void startNewChat();
    const undoArchive = (): void =>
      void sent.then((r) => (r.type === "ok" ? unarchive([idStr], restore, sessionAlive) : undefined));
    showToast(
      removed?.title
        ? t("chat:history.archived_named", { title: removed.title })
        : t("chat:history.archived"),
      "success",
      { duration: 6000, actionLabel: t("common:actions.undo"), onAction: undoArchive },
    );
    const result = await sent;
    if (result.type === "ok" || !sessionAlive()) return;
    restore();
    // Reopened only if still on the blank chat opened by the archive.
    const blank = currentChatId.value === null && !messages.value.length && !refs.attachedFiles?.value.length;
    if (wasCurrent && blank && !isStreaming.value) void loadChat(idStr);
    reportFailure(showToast, result, t("chat:history.archive_failed"), {
      unconfirmed: t("chat:history.archive_unconfirmed"),
    });
  }

  const isArchived = (id: string | null): boolean =>
    chats.value.some((c) => String(c.id) === id && !!c.archived);

  async function restoreChat(id: string): Promise<void> {
    forgetChat(id);
    await unarchive([id], () => void loadChatsList(), captureSession(http.session));
  }

  // Optimistic: the title changes at once and comes back if the server refuses (unless it changed in between).
  async function _doRenameChat(id: string, newTitle: string): Promise<boolean> {
    const title = (newTitle || "").trim();
    if (!title) return false;
    const chat = chats.value.find((c) => String(c.id) === String(id));
    const prevTitle = chat?.title;
    const isCurrent = String(currentChatId.value) === String(id);
    const prevCurrentTitle = currentChatTitle.value;
    forgetChat(String(id));
    if (chat) chat.title = title;
    if (isCurrent) currentChatTitle.value = title;
    const r = await http.patch("/api/saved/chats/" + id, { title });
    if (r.type === "ok") return true;
    if (chat && prevTitle !== undefined && chat.title === title) chat.title = prevTitle;
    if (isCurrent && currentChatTitle.value === title) currentChatTitle.value = prevCurrentTitle;
    reportFailure(showToast, r, t("chat:history.rename_failed"), {
      unconfirmed: t("chat:history.rename_unconfirmed"),
    });
    return false;
  }

  async function renameChat(id: string, previous: string): Promise<void> {
    const title = await openPrompt(t("chat:history.rename_title"), previous);
    if (!title || !title.trim()) return;
    await _doRenameChat(id, title);
  }

  const g = globals();
  if (!unloadListening && typeof g.addEventListener === "function") {
    unloadListening = true;
    g.addEventListener("beforeunload", () => {
      for (const pid of pendingDeletes) {
        void http.request("/api/saved/chats/" + pid, { method: "DELETE", keepalive: true });
      }
      pendingDeletes.clear();
    });
  }

  // "N background tasks will be stopped": note for the confirmation, read after it opens, waited 3 s at most.
  async function jobsWarning(ids: readonly string[]): Promise<string> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const delay = new Promise<number>((r) => (timer = setTimeout(() => r(0), TASKS_DELAY_MS)));
    const count = Promise.resolve(deps.countActiveJobs?.(ids) ?? 0).catch((err: unknown) => {
      log.warn("[chat] active jobs count failed", err);
      return 0;
    });
    const n = await Promise.race([count, delay]);
    clearTimeout(timer);
    return n > 0 ? t("chat:history.jobs_warning", { count: n }) : "";
  }

  async function deleteChat(id: string): Promise<void> {
    if (!id) return;
    // Irreversible once the toast has passed: the confirmation stays.
    if (
      !(await openConfirm(
        t("chat:history.delete_title"),
        t("chat:history.delete_text"),
        true,
        t("common:actions.delete"),
        undefined,
        jobsWarning([String(id)]),
      ))
    )
      return;
    const idStr = String(id);
    safely("[chat] run stop failed", () => deps.stopRunForChat?.(idStr));
    const idx = chats.value.findIndex((c) => String(c.id) === idStr);
    const removed = chats.value[idx];
    forgetChat(idStr);
    if (removed) chats.value.splice(idx, 1);
    if (String(currentChatId.value) === idStr) void startNewChat();
    let undone = false;
    const sessionAlive = captureSession(http.session);
    // Restore by identity: the list may have changed during the 5 s of the toast.
    const restoreRow = (): void => {
      if (!removed || chats.value.some((c) => String(c.id) === idStr)) return;
      chats.value.splice(Math.min(idx, chats.value.length), 0, removed);
    };
    pendingDeletes.add(idStr);
    const undoDelete = (): void => {
      undone = true;
      pendingDeletes.delete(idStr);
      if (!sessionAlive()) return;
      restoreRow();
      showToast(t("chat:history.delete_undone"));
    };
    const expireDelete = async (): Promise<void> => {
      if (undone) return;
      if (!sessionAlive()) {
        pendingDeletes.delete(idStr);
        return;
      }
      const r = await http.delete("/api/saved/chats/" + id);
      if (r.type !== "ok" && sessionAlive()) {
        restoreRow();
        reportFailure(showToast, r, t("chat:history.delete_failed"), {
          unconfirmed: t("chat:history.delete_unconfirmed"),
        });
      }
      pendingDeletes.delete(idStr);
    };
    showToast(t("chat:history.deleted"), "success", {
      duration: 5000,
      actionLabel: t("common:actions.undo"),
      onAction: undoDelete,
      onExpire: expireDelete,
    });
  }

  /** Chats deleted in Settings or elsewhere, all those of the list but the archived ones by default: the thread shown leaves with them. */
  function leaveDeletedChats(
    ids: readonly string[] = chats.value.filter((c) => !c.archived).map((c) => String(c.id)),
  ): void {
    const id = currentChatId.value;
    forgetChat();
    if (id === null || !ids.includes(id)) return;
    pendingDeletes.add(id);
    void startNewChat();
    void nextTick(() => pendingDeletes.delete(id));
  }

  const chatSelectMode = ref(false);
  const chatSelected = ref<string[]>([]);

  function toggleChatSelectMode(): void {
    chatSelectMode.value = !chatSelectMode.value;
    chatSelected.value = [];
  }

  const toggleChatSelect = (id: string): void => toggleItem(chatSelected.value, id);

  function finishGroup(message: string, type = "success", undo?: () => void): void {
    if (message)
      showToast(
        message,
        type,
        undo ? { duration: 6000, actionLabel: t("common:actions.undo"), onAction: undo } : {},
      );
    ctx.announce?.(message || "");
    chatSelected.value = [];
    chatSelectMode.value = false;
  }

  // Bulk action: optimistic removal, batch request, list re-read from the server on failure.
  async function runBulk(
    ids: string[],
    route: string,
    key: "archived" | "deleted",
    success: (n: number) => string,
    failure: string,
    unconfirmed: string,
    undo?: () => void,
  ): Promise<void> {
    const set = new Set(ids.map(String));
    for (const id of set) forgetChat(id);
    chats.value = chats.value.filter((c) => !set.has(String(c.id)));
    if (key === "deleted") for (const id of set) pendingDeletes.add(id);
    if (set.has(String(currentChatId.value))) void startNewChat();
    const r = await http.post(route, { ids }, schemaBody);
    for (const id of set) pendingDeletes.delete(id);
    if (r.type === "ok") {
      const n = objectOrEmpty(r.value)[key];
      finishGroup(success(n != null ? Number(n) : ids.length), "success", undo);
    } else {
      void loadChatsList();
      finishGroup(failureMessage(r, failure, { unconfirmed }) ?? "", "error");
    }
  }

  async function bulkArchiveChats(): Promise<void> {
    const ids = chatSelected.value.filter((id) => !isArchived(id));
    if (!ids.length) return;
    const sessionAlive = captureSession(http.session);
    const before = chats.value.slice();
    await runBulk(
      ids,
      "/api/saved/chats/archive-batch",
      "archived",
      (n) => t("chat:history.bulk_archived", { count: n }),
      t("chat:history.bulk_archive_failed"),
      t("chat:history.archive_unconfirmed"),
      () =>
        void unarchive(
          ids,
          () => {
            chats.value = [
              ...chats.value.filter((c) => !ids.includes(String(c.id))),
              ...before.filter((c) => ids.includes(String(c.id))),
            ];
          },
          sessionAlive,
        ),
    );
  }

  async function bulkDeleteChats(): Promise<void> {
    const ids = chatSelected.value.slice();
    if (!ids.length) return;
    if (
      !(await openConfirm(
        t("chat:history.bulk_delete_title", { count: ids.length }),
        t("chat:history.bulk_delete_text"),
        true,
        t("common:actions.delete"),
        undefined,
        jobsWarning(ids),
      ))
    )
      return;
    await runBulk(
      ids,
      "/api/saved/chats/delete-batch",
      "deleted",
      (n) => t("chat:history.bulk_deleted", { count: n }),
      t("chat:history.delete_failed"),
      t("chat:history.delete_unconfirmed"),
    );
  }

  return {
    loadChatsList,
    startNewChat,
    leaveDeletedChats,
    loadChat,
    archiveChat,
    isArchived,
    restoreChat,
    renameChat,
    _doRenameChat,
    deleteChat,
    chatSelectMode,
    chatSelected,
    toggleChatSelectMode,
    toggleChatSelect,
    bulkArchiveChats,
    bulkDeleteChats,
  };
}
