// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/core/types.ts — chat core shapes: mutable message and tool step, stream event applied to the view, refs and context provided by the root. */
import type {
  ApprovalChatMode,
  BetaChoices,
  BetaFeature,
  BetaState,
  BilanTache,
  MetaOutils,
  ResumeReveil,
} from "@elpis/contracts";
import type { Ref } from "vue";

import type { HttpClient } from "../../../platform/http/client";
import type { BlockStreamState } from "../render/stream-blocks.ts";
import type { RenderedBlock, StreamHolder } from "../render/stream-holder.ts";
import type { RoutinesSurface } from "../../routines/routines";
import type { ChatConfig } from "../../settings/types";
import type { AgentsSlash, SandboxSlash } from "../composer/slash-commands.ts";
import type { TextKey } from "../../../platform/i18n";

export type Dict = Record<string, unknown>;

interface ToolLog {
  level: string;
  message: string;
  logger: string;
  at: number;
}

/** Tool step of a message (set at `tool_call`, completed as events arrive). */
export interface ChatStep {
  name: string;
  status?: string;
  args?: Dict | null;
  result?: unknown;
  callId?: string | null;
  seg?: number;
  round?: number;
  _kind?: string;
  _is_error?: boolean;
  thinking?: string;
  thinkingOpen?: boolean;
  /** Duration of the reasoning that precedes the call. */
  thinkingMs?: number;
  /** Length of the full result when `result` is an excerpt (reload). */
  resultLength?: number;
  durationMs?: number;
  /** Call timestamp (live): duration of a stopped step. */
  startedAt?: number;
  progress?: number;
  progressInfo?: { value: number; total: number | null; pct: number | null; message: string; at: number };
  logs?: ToolLog[];
  shellOut?: string | null;
  shellSeq?: number;
  shellDone?: boolean;
  shellRc?: number | null;
  shellMs?: number;
  shellLiveTruncated?: boolean;
  stats?: Dict | null;
  reasonLabel?: string;
  /** The call waits for the user's approval. */
  approvalPending?: boolean;
  /** Refused by the user or a rule, said before its result comes. */
  denied?: boolean;
  [key: string]: unknown;
}

export interface SubAgentTool {
  tool: string;
  args_preview: string;
  status: string;
  result_preview?: string;
}

/** Entry of a sub-agent's layout: narration (`text`) or tool step. */
export interface TranscriptEntry {
  text?: string;
  /** Parent agent message delivered to the background agent (`task_send`). */
  parent?: string;
  tool?: string;
  args_preview?: string;
  status?: string;
  result_preview?: string;
}

/** Run of a sub-agent (`task` tool), persistent card of the message. */
export interface TaskRun {
  id: string | null;
  /** `task` call of the message: the sub-agent's steps attach to it. */
  callId?: string | null;
  agent?: string;
  label?: string;
  prompt?: string;
  state: string;
  tokens?: number;
  depth?: number;
  steps_total?: number;
  input_tokens?: number;
  output_tokens?: number;
  cache_tokens?: number;
  think_tokens?: number;
  /** Started in the background: its state follows its job after the turn (`chat_job`, background task list). */
  background?: boolean;
  job_id?: string | null;
  duration_ms?: number;
  tools?: SubAgentTool[];
  transcript?: TranscriptEntry[];
  progress?: { step: number; max_steps: number } | null;
  result?: string;
  cancelRequested?: boolean;
  cancelSent?: boolean;
  /** Harness block (`harness` of the final step), validated on receipt. */
  harness?: BilanTache;
  [key: string]: unknown;
}

export interface ChatCapture {
  blobUrl?: string | null;
  serverUrl?: string;
  tool?: string;
  stepIdx?: number;
  step?: number;
  sid?: string | null;
  ts?: number;
  args?: unknown;
  pending?: boolean;
  [key: string]: unknown;
}

/** Conversation message: persisted fields and stream display fields (`_md*`, `_pp*`, status). */
export interface ChatMessageData {
  role: string;
  origin?: string | null;
  wake?: ResumeReveil | null;
  content?: string;
  displayContent?: string;
  thinking?: string;
  thinkingOpen?: boolean;
  thinkingTruncated?: boolean;
  resume_thinking?: string;
  /** Reasoning written before the answer, sent back with the history on every later request. */
  reasoning_content?: string;
  isStreaming?: boolean;
  isError?: boolean;
  errorMessage?: string;
  errorDetail?: string;
  errorKind?: string;
  isTruncated?: boolean;
  toolLoopTruncated?: boolean;
  toolLoopStats?: Dict | null;
  iterBudget?: { n: number; max: number } | null;
  toolSteps?: ChatStep[];
  segTexts?: string[];
  taskRuns?: TaskRun[];
  webScreenshots?: ChatCapture[];
  webScreenshotIdx?: number | null;
  webScreenshotExpanded?: boolean;
  images?: { dataUrl: string; name?: string; mimeType?: string }[];
  files?: unknown[];
  image_request?: Dict | null;
  tool_history?: unknown[] | null;
  tool_history_delta?: boolean;
  /** Durations, reasoning, captures and stops of the steps, saved with the message. */
  tool_meta?: MetaOutils | null;
  metrics?: Dict | null;
  run_ids?: unknown[] | null;
  files_changed?: unknown[] | null;
  compactions?: unknown[] | null;
  pruned?: number;
  kind?: string;
  ts?: number | null;
  round?: number | null;
  tokens_after?: number | null;
  summary?: string | null;
  _statusLine?: string;
  /** Kind of a status line written here (not by the server): `think` = waiting for the first event, `delta` = tool call being written. */
  _statusKind?: "think" | "connect" | "delta";
  /** Catalogue key of the phrase this turn shows while it waits (drawn once, when the turn starts). */
  _waitPhrase?: TextKey;
  _pendingPreContent?: string;
  _mdBlocks?: RenderedBlock[] | null;
  _mdActiveHtml?: string;
  /** Text whose exact render is `_mdActiveHtml` (empty: the next addition goes through a render). */
  _mdActiveText?: string;
  _mdStream?: BlockStreamState | null;
  _ppBlocks?: RenderedBlock[] | null;
  _ppStream?: BlockStreamState | null;
  /** Display carrier of the stream in progress (outside reactivity), released when the message leaves the stream. */
  _stream?: StreamHolder | null;
  _prefillPct?: number;
  _prefillCachePct?: number;
  _thinkingStartedAt?: number;
  _thinkingEndedAt?: number;
  /** Duration of the final reasoning read back from history. */
  _thinkingMs?: number;
  /** Reasoning of the previous call already set on its step (tool off-list): the next one restarts from zero. */
  _thinkingSet?: boolean;
  _lastToolResultAt?: number | null;
  _modelLoad?: Dict | null;
  _followBubble?: boolean;
  _respondNowPrefill?: string;
  [key: string]: unknown;
}

/** Stream event decoded by `SuiviFlux` (valid, or off-contract, reported and passed to the view). */
export interface StreamData {
  type: string;
  chat_id?: string;
  text?: string;
  n?: number;
  name?: string;
  call_id?: string;
  args?: Dict | null;
  result?: string;
  iter?: number;
  index?: number;
  name_delta?: string;
  args_delta?: string;
  reset?: boolean;
  [key: string]: unknown;
}

export interface ChatSummary {
  id: string;
  title: string;
  _renamed?: boolean;
  [key: string]: unknown;
}

export interface User {
  username?: string;
  display_name?: string;
  role?: string;
  [key: string]: unknown;
}

interface ChatSettings {
  sandbox_path_display?: string | null;
  enable_editor?: boolean;
  enable_mcp?: boolean;
  live_shell_enabled?: boolean;
  mcp_servers?: { id?: unknown; visible?: boolean; [key: string]: unknown }[];
  assistant_name?: string;
  approval_mode_default?: ApprovalChatMode;
  beta?: BetaState;
  beta_features?: BetaChoices;
  [key: string]: unknown;
}

/** Shared refs provided by the root. */
export interface ChatRootRefs {
  user: Ref<User | null>;
  settings: Ref<ChatSettings>;
  config: Ref<ChatConfig>;
  messages: Ref<ChatMessageData[]>;
  currentChatId: Ref<string | null>;
  inputMessage: Ref<string>;
  inputRef: Ref<HTMLTextAreaElement | null>;
  isStreaming: Ref<boolean>;
  currentView: Ref<string>;
  isUserScrolling: Ref<boolean>;
  showSidebar?: Ref<boolean>;
  features?: Ref<Record<string, unknown> | null>;
  chatProject?: Ref<string | null>;
}

export interface ToastOptions {
  duration?: number;
  actionLabel?: string;
  onAction?: () => void;
}

interface WriteEnd {
  success: boolean;
  finalContent?: string | null;
  disk?: unknown;
}

interface EditorModel {
  isDisposed(): boolean;
}

/** Root context: utilities and lazy proxies to the other modules. */
export interface ChatContext {
  showToast(message: string, type?: string, options?: ToastOptions): void;
  /** Typed REST client of the application (chat features move onto it one by one). */
  http: HttpClient;
  openConfirm(title: string, text: string, danger?: boolean, ok?: string, cancel?: string): Promise<boolean>;
  openPrompt(title: string, value?: string, index?: string): Promise<string | null | undefined>;
  readonly showSidebar?: Ref<boolean>;
  readonly autoResize?: () => void;
  readonly fileInput?: Ref<HTMLInputElement | null> | null;
  readonly announce?: (message: string) => void;
  readonly pinnedServers?: Ref<{ id?: unknown; name?: string; type?: string; shared?: boolean }[]>;
  readonly models?: Record<string, EditorModel | undefined> | null;
  _lockAutoScroll?: () => void;
  checkAuth?: () => Promise<unknown>;
  clearSavedSession?: () => void;
  loadChatsList?: () => unknown;
  /** End of a reply nobody watched; `onScreen`: its chat is displayed, behind another window. */
  notifyChatEnd?: (id: string, o: { title: string; failed: boolean; onScreen: boolean }) => void;
  refreshNotifBadge?: () => void;
  onNotificationEvent?: (data: unknown) => void;
  openSettingsTab?: (tab?: string) => unknown;
  openHelp?: (section?: string) => unknown;
  /** Page of the console. */
  goToAdmin?: (page: string) => unknown;
  openInEditor?: (path: string) => unknown;
  /** Opens an image shown in the chat in the Studio's editor. */
  openInStudio?: (id: string) => Promise<void>;
  closeSettings?: (withoutConfirm?: boolean) => unknown;
  loadSettingsData?: () => unknown;
  checkExternalModsSoon?: (delay?: number) => void;
  loadSandboxFiles?: () => unknown;
  isStreamActive?: (path: string) => boolean;
  streamOpenForWrite?: (
    path: string,
    o: { append: boolean; preloadContent: string | null },
  ) => Promise<boolean>;
  streamLocateEdit?: (path: string, o: Dict) => Promise<boolean>;
  streamWriteChunk?: (path: string, chunk: string) => void;
  streamFinalize?: (path: string, o: WriteEnd) => Promise<unknown> | unknown;
  getStreamPreSnapshot?: (path: string) => string | null;
  capturePreWrite?: (path: string) => string | null;
  updateEditor?: (path: string, content: string, disk?: unknown) => Promise<unknown>;
  editorIsViewerPath?: (path: string) => boolean;
  editorRefreshViewer?: (path: string) => Promise<unknown>;
  /** `/agents` command (Agents page and sub-agent setting of the root). */
  readonly agentsCommand?: AgentsSlash | null;
  /** `/sandbox` command (sandbox of Settings). */
  readonly sandbox?: SandboxSlash | null;
  readonly routines?: RoutinesSurface | null;
  isBetaAvailable?: (id: BetaFeature) => boolean;
  [key: string]: unknown;
}
