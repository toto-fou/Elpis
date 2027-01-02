// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/core/state.ts — chat core state: refs read by the templates (conversation, turn, tools, models, panels) and internal stream state (buffers, timers, generation tokens). */
import type { ApprovalAnswer, ApprovalChatMode, ApprovalScope } from "@elpis/contracts";
import { computed, ref, shallowRef, watch } from "vue";

import type { AssistantState } from "./assistants.ts";
import type { EngineMeta, LlmHealth } from "../models/models.ts";
import type { Dict, ChatSummary } from "./types.ts";
import type { SessionTask } from "../tools/types.ts";
import type { Skill } from "../composer/catalogue.ts";

interface WaitQueue {
  kind: string;
  model: string;
  loaded: unknown;
  position: number;
  active: number;
  est_ms: number;
  pct: number | null;
  stage: string;
  stages: unknown[];
  started_at: number;
}

interface StreamCompressionStatus {
  path: string;
  external: boolean;
  model: string;
  turns: number;
  tokens: number;
  ctx_size: number;
  pct: number;
  est_ms: number;
  started_at: number;
  msg_idx: number;
}

interface CompactionNotice {
  state: string;
  chatId: string;
  since?: number;
  reason?: string;
}

export interface Occupancy {
  used: number;
  total: number;
  pct: number;
  persisted?: boolean;
}

interface DirectLine {
  model: string;
  secLabel: string;
  tokPerSec: number | null;
  ctxLabel: string;
  pct: number;
  part: number;
}

export interface QuestionAsk {
  q: string;
  options: string[];
  multi: boolean;
  _sel: string[];
  _free: string;
}

/** Call waiting for the user's answer (`approval_request`): the card above the composer. */
export interface Approval {
  readonly chatId: string;
  /** `<call>#<n>`: a connection asked for by a running command. */
  readonly callId: string;
  readonly tool: string;
  /** Keys an approval is kept as (`approvalLabel`). */
  readonly reasons: readonly string[];
  /** Ports of the hosts it joins. */
  readonly ports: readonly number[];
  readonly args: Readonly<Record<string, unknown>>;
  readonly step: number;
  readonly steps: number;
  /** Approvals the card offers, in the order of its buttons. */
  readonly scopes: readonly ApprovalScope[];
  /** What was answered here, shown until the card folds. */
  readonly answer: ApprovalAnswer | null;
}

interface AskPanel {
  items: QuestionAsk[];
  idx: number;
  /** False after "Answer freely": the composer is normal and the bullet offers to resume. */
  open: boolean;
  /** Composer text set aside while the questionnaire is open. */
  draft: string;
}

export interface McpCategory {
  name: string;
  label?: string;
  color?: string;
  default_on?: boolean;
  tools?: { name: string; [key: string]: unknown }[];
  [key: string]: unknown;
}

export interface ManifestServer {
  name: string;
  default_on?: boolean;
  [key: string]: unknown;
}

interface TaskModal {
  idx: number;
  ri: number;
  cid: string | null;
  snap: unknown;
}

export interface AttachedFile {
  name: string;
  content?: string;
  isImage?: boolean;
  mimeType?: string;
  /** File the assistant opens in the sandbox: the one of the computer until it is sent, then its path there. */
  file?: File;
  path?: string;
  size?: number;
}

/** Chat core refs, exposed as they are to the root. */
export function createChatState() {
  const composeColRef = ref<HTMLElement | null>(null);
  const composerHeight = ref(0);
  let observer: ResizeObserver | null = null;
  // Real height of the composer column, read by the observer after layout (its first notification follows mounting): the end of the thread and the "bottom" button align to it.
  watch(composeColRef, (el) => {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    if (!el || typeof ResizeObserver === "undefined") {
      composerHeight.value = el?.offsetHeight || 0;
      return;
    }
    observer = new ResizeObserver(() => {
      composerHeight.value = el.offsetHeight || 0;
    });
    observer.observe(el);
  });
  const ctxRealPct = ref(0);
  return {
    chats: ref<ChatSummary[]>([]),
    currentChatTitle: ref(""),
    titleFlash: ref(false),
    chatContainer: ref<HTMLElement | null>(null),
    isThinking: ref(false),
    statusText: ref(""),
    /** True while a retry of the stream request is shown in `statusText`. */
    reconnecting: ref(false),
    queueStatus: ref<WaitQueue | null>(null),
    todoList: ref<SessionTask[]>([]),
    todoPanelOpen: ref(false),
    composeColRef,
    composerHeight,
    chatBottomPad: computed(() => Math.max(128, (composerHeight.value || 0) + 40)),
    scrollBtnBottom: computed(() => Math.max(144, (composerHeight.value || 0) + 36)),
    compressionStatus: ref<StreamCompressionStatus | null>(null),
    compressionProgress: ref(0),
    compressionCapped: ref<{ round: number; max: number } | null>(null),
    compressionState: ref<Dict | null>(null),
    manualCompressBusy: ref(false),
    compactionNotice: ref<CompactionNotice | null>(null),
    manualCompressChatId: ref<string | null>(null),
    abortController: shallowRef<AbortController | null>(null),
    pendingWrite: ref<{ path: string } | null>(null),
    ctxRealPct,
    conversationTooLong: computed(() => ctxRealPct.value >= 90),
    ctxUsage: ref<Occupancy | null>(null),
    showChatMenu: ref(false),
    attachedFiles: ref<AttachedFile[]>([]),
    localTools: ref<Record<string, boolean>>({}),
    mcpUserCategories: ref<McpCategory[]>([]),
    showMcpPanel: ref(false),
    manifestServers: ref<ManifestServer[]>([]),
    manifestTools: ref<Record<string, boolean>>({}),
    excludedTools: ref<Record<string, boolean>>({}),
    openToolCats: ref<Record<string, boolean>>({}),
    planMode: ref(false),
    /** Approval mode chosen for this chat; `null` follows the account's default. */
    approvalMode: ref<ApprovalChatMode | null>(null),
    /** What this chat keeps allowed (`approvalLabel`). */
    approvalGrants: ref<readonly string[]>([]),
    showApprovalMenu: ref(false),
    showComposerPlus: ref(false),
    composerPlusRef: ref<HTMLElement | null>(null),
    availableModels: ref<string[]>([]),
    activeModelIds: ref<string[]>([]),
    selectedModel: ref(""),
    selectedConnector: ref<string | number | null>(""),
    selectedEngineMeta: ref<EngineMeta | Record<string, unknown> | null>({
      key: "builtin",
      llamacpp: true,
      label: "",
      loaded: [],
      n_ctx: 0,
    }),
    llmHealth: ref<LlmHealth | null>(null),
    liveGen: ref<DirectLine | null>(null),
    isLoadingModel: ref<string | boolean>(false),
    showModelManager: ref(false),
    showModelProps: ref(false),
    modelPropsData: ref<unknown>(null),
    modelPropsLoading: ref(false),
    taskModal: ref<TaskModal | null>(null),
    taskModalStep: ref<number | null>(null),
    activeRunIds: ref<string[]>([]),
    followedRunChatId: ref<string | null>(null),
    askUserPanel: ref<AskPanel | null>(null),
    pendingApproval: ref<Approval | null>(null),
    toolInfo: ref<Dict | null>(null),
    assistantForm: ref<AssistantState>({ open: false, id: "", values: {} }),
    editingChatTitle: ref(false),
    chatTitleDraft: ref(""),
  };
}

export type ChatState = ReturnType<typeof createChatState>;

interface DirectCounter {
  base: number;
  /** Tokens generated beyond the last real occupancy (`base`): reasoning and reply still in the engine cache. */
  inProgress: number;
  /** Tokens of the current request reported by the engine (`decode_progress`), which the next measure will cover. */
  call: number;
  /** Iteration of the request whose `call` counts the output. */
  iter: number | null;
  /** Tokens/s of the current request reported by the engine; `null` until it has reported any. */
  rate: number | null;
  total: number;
}

/** What the composer held when a message left it. */
export interface Draft {
  text: string;
  files: readonly AttachedFile[];
  skills: readonly Skill[];
}

/** Run being read right now (send or re-attach). */
export interface ReadRun {
  /** Drawn by the page for a send: every attempt carries it. */
  id: string;
  /** `knownRuns` of its thread, whatever the page shows since. */
  known: Map<string, boolean>;
  gen: number;
  chatId: string | null;
  /** A request that carries it is under way. */
  sending?: boolean;
  /** The server took it: until then, leaving the chat does not cut its request. */
  posted: boolean;
  detached: boolean;
  attached?: boolean;
  /** Stopped, or given back to the composer: nothing more of it is sent. */
  stopped?: boolean;
  /** Chat created by this turn, model title not yet received by the stream. */
  expectedTitle?: boolean;
}

export type UnsentMessage = Draft & { run: Pick<ReadRun, "id" | "chatId"> & Partial<ReadRun> };

/** Internal stream state (outside reactivity): buffers, timers, generation guard. */
export interface StreamState {
  streamBuf: string;
  thinkBuf: string;
  preContentBuf: string;
  toolsExecutedThisTurn: boolean;
  streamToolPhase: boolean;
  ctxLive: DirectCounter | null;
  lastCtxUsed: number;
  genStartMs: number;
  /** Client time (ms) of the replayed event being applied; `null` live. */
  replayInstant: number | null;
  /** Arrival of the first chunk of the reasoning buffer: start of a reasoning block opening. */
  thinkingReceivedAt: number | null;
  genTicker: ReturnType<typeof setInterval> | null;
  streamingForChatId: string | null;
  currentRun: ReadRun | null;
  replaying: boolean;
  activeGen: number;
  pendingReattach: string | null;
  pendingAskUser: QuestionAsk[] | null;
  composeRestoreDraft: string | null;
  todoTouchedThisTurn: boolean;
  shellPend: Map<string, { chunk: string; seq: number }>;
  /** Runs of the thread shown: `true` once the page has the end of the answer. */
  knownRuns: Map<string, boolean>;
  /** Messages the server has not accepted. */
  unsent: UnsentMessage[];
}

/** Id of a chat for the server; empty for a page whose chat it did not create. */
export const serverId = (chatId: string | null): string => (chatId && !chatId.startsWith("__") ? chatId : "");

export function createStreamState(): StreamState {
  return {
    streamBuf: "",
    thinkBuf: "",
    preContentBuf: "",
    toolsExecutedThisTurn: false,
    streamToolPhase: false,
    ctxLive: null,
    lastCtxUsed: 0,
    genStartMs: 0,
    replayInstant: null,
    thinkingReceivedAt: null,
    genTicker: null,
    streamingForChatId: null,
    currentRun: null,
    replaying: false,
    activeGen: 0,
    pendingReattach: null,
    pendingAskUser: null,
    composeRestoreDraft: null,
    todoTouchedThisTurn: false,
    shellPend: new Map(),
    knownRuns: new Map(),
    unsent: [],
  };
}

/** Instant of a stream event: its emission time during replay, else now. */
export function streamInstant(f: StreamState): number {
  return f.replayInstant ?? Date.now();
}
