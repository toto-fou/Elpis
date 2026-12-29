// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/message/types.ts — displayed message and the data/actions adapter used by the Message components (the legacy app during coexistence). */
import type { ResumeReveil } from "@elpis/contracts";
import type { MessageMarkdown } from "../../../components/chat/MarkdownContent.vue";
import type { MessageNarration } from "../../../components/chat/LiveNarration.vue";
import type { ToolStep, SubAgentRun, SegmentGroup, ToolMessage, MessageUiPatch } from "../tools/types";
import type { ImageProgress } from "../../images/formats";
import type { StreamHolder } from "../render/stream-holder";
import type { DisplayedImage } from "../../images/sharing";

interface MessageMetrics {
  model?: string;
  duration?: number;
  read_tps?: number | string;
  write_tps?: number | string;
  output_tokens?: number;
  thinking_tokens_estimated?: boolean;
  kv_cache?: { used: number; total: number; pct: number } | null;
}

export interface WebCapture {
  tool?: string;
  blobUrl?: string | null;
  /** Server address of the capture (re-read on reload, may have expired). */
  serverUrl?: string;
  /** Position in `toolSteps` of the step that took it. */
  stepIdx?: number;
  pending?: boolean;
}

/** A file of a message: the length of its text, or its place in the sandbox. */
export interface AttachedFile {
  name: string;
  lines?: number;
  path?: string;
  size?: number;
}

interface ImageAttachment {
  dataUrl: string;
  name?: string;
}

interface ImageRequestInfo {
  ref_image_id?: string | null;
  size?: string;
  n?: number;
}

interface LoopStats {
  iterations?: number;
  max_iterations?: number;
  tool_calls_done?: number;
}

export interface DisplayedMessage extends MessageMarkdown, MessageNarration, ToolMessage {
  role: string;
  /** "job_wake": message delivered by a background task, shown as a wake-up line. */
  origin?: string | null;
  wake?: ResumeReveil | null;
  content?: string | null;
  isError?: boolean;
  /** Kind of a thread notice: "compaction" (default) or "rag_search" (a document search stored by earlier versions, kept hidden). */
  kind?: string;
  errorMessage?: string | null;
  errorDetail?: string | null;
  errorKind?: string | null;
  isTruncated?: boolean;
  toolLoopTruncated?: boolean;
  toolLoopStats?: LoopStats | null;
  iterBudget?: { n: number; max: number } | null;
  pruned?: number;
  thinking?: string | null;
  thinkingOpen?: boolean;
  thinkingTruncated?: boolean;
  _pipelineOpen?: boolean;
  summary?: string | null;
  tokens_after?: number | null;
  ts?: string | number | null;
  metrics?: MessageMetrics | null;
  webScreenshots?: readonly WebCapture[] | null;
  webScreenshotIdx?: number | null;
  webScreenshotExpanded?: boolean;
  taskRuns?: readonly SubAgentRun[] | null;
  images?: readonly ImageAttachment[] | null;
  files?: readonly AttachedFile[] | null;
  image_request?: ImageRequestInfo | null;
  generated_images?: readonly DisplayedImage[] | null;
  revised_prompt?: string | null;
  image_meta?: unknown;
  image_error?: unknown;
  _toolImageProgress?: ImageProgress | null;
  tool_images?: readonly DisplayedImage[] | null;
  tool_history?: readonly unknown[] | null;
  run_ids?: readonly string[] | null;
  _journalTruncated?: boolean;
  toolSteps?: readonly ToolStep[] | null;
  /** Narrations of the turn's segments (text written between two tools), in order. */
  segTexts?: readonly string[] | null;
  /** Expanded lines of the timeline thread (reasoning, step groups), keyed by block. */
  _threadOpen?: Readonly<Record<string, boolean>> | null;
  _thinkingMs?: number;
  /** Reasoning collapsed by hand when the account wants them expanded (classic layout). */
  _thinkingReplie?: boolean;
  _thinkingStartedAt?: number;
  _thinkingEndedAt?: number;
  /** Carrier of the current stream: body, narration and reasoning updated without replacing the message. */
  _stream?: StreamHolder | null;
}

export interface MessageEntry {
  idx: number;
  msg: DisplayedMessage;
  /** Wake-ups and replies that continue this agent message's bubble (display grouping). */
  suite?: readonly MessageEntry[];
}

interface DisplaySettings {
  assistant_name?: string;
  live_shell_enabled?: boolean;
  skin?: string;
  enable_editor?: boolean;
}

export type Pipeline =
  | { show: false }
  | { show: true; nTools: number; nComp: number; running: boolean; label: string; summary: string };

export interface PhaseStatus {
  kind: string;
  label: string;
  /** What a screen reader hears instead of the label (the waiting phrase is for the eyes only). */
  spoken?: string;
}

export interface EffectLine {
  key: string;
  kind: string;
  label: string;
  storeLabel?: string;
  title?: string;
  running?: boolean;
  error?: boolean;
  full?: boolean;
  op?: string | null;
  content?: string;
  target?: string;
  message?: string;
}

export interface EffectDetail {
  state: string;
  error?: string;
  undoing?: boolean;
  data?: {
    undone?: boolean;
    action?: string;
    n_before?: number;
    n_after?: number;
    removed?: readonly string[];
    added?: readonly string[];
    can_undo?: boolean;
  } | null;
}

export interface DiffLine {
  t: string;
  text: string;
}

export interface ChangedFile {
  path: string;
  name: string;
  dir: string;
  change?: string;
  from?: string;
  loading?: boolean;
  error?: string | null;
  computed?: boolean;
  noStats?: boolean;
  additions: number;
  deletions: number;
  open?: boolean;
  lines?: readonly DiffLine[] | null;
  truncated?: boolean;
}

export interface ViewerImage {
  id: string;
  url: string;
}

/** What the Message components read and call on the legacy app (its root, `$root`). */
export interface MessageContext {
  readonly settings: DisplaySettings;
  readonly user: { username?: string; avatar?: string | null };
  readonly currentSkin: { brand?: unknown };
  readonly brandName: string;
  /** Assistant avatar: the application logo (console), otherwise Elpis's. */
  readonly appLogo: string;
  readonly lastAssistantIdx: number;
  readonly isStreaming: boolean;
  readonly editingMessageIndex: number | null;
  readonly editMessageText: string;
  readonly messageSearchQ: string;
  readonly messageSearchActive: boolean;
  readonly compressionStatus: unknown;
  readonly voiceReadingIdx: number | null;
  readonly voiceCanRead: boolean;
  /** Line highlighted after a jump (plan, search), set by the windowing. */
  readonly vsFlashIdx?: number | null;
  setMsgUi(entry: MessageEntry, patch: MessageUiPatch): void;
  handleMarkdownClick(e: MouseEvent): void;
  showToast(message: string, type?: string): void;
  startEditMessage(idx: number): void;
  submitEditMessage(idx: number): unknown;
  cancelEditMessage(): void;
  saveThisPrompt(content: string | null | undefined): unknown;
  fmtNoticeTs(ts: string | number): string;
  fmtThinkingMeta(msg: DisplayedMessage): string;
  respondNow(idx: number): unknown;
  pipelineFor(msg: DisplayedMessage): Pipeline;
  segGroupsFor(msg: DisplayedMessage): readonly SegmentGroup[];
  toggleToolDetail(entry: MessageEntry, flat: number, gi: number): void;
  webShotToggleExpand(msg: DisplayedMessage): void;
  webShotPrev(msg: DisplayedMessage): void;
  webShotNext(msg: DisplayedMessage): void;
  webShotGoto(msg: DisplayedMessage, i: number): void;
  openTaskModal(entry: MessageEntry, index: number): void;
  cancelTaskRun(run: SubAgentRun): unknown;
  effectLinesFor(msg: DisplayedMessage, idx: number): readonly EffectLine[];
  effectIsOpen(line: EffectLine): boolean;
  effectDetail(line: EffectLine): EffectDetail | null;
  toggleEffect(line: EffectLine): void;
  undoMemoryEffect(line: EffectLine): unknown;
  manageMemory(): void;
  statusPhase(msg: DisplayedMessage): PhaseStatus | null;
  isImageMessage(msg: DisplayedMessage): boolean;
  imagePromptFor(idx: number): string;
  imageReqDims(req: ImageRequestInfo | null): { w: number; h: number; n: number };
  imageRequestFor(idx: number): ImageRequestInfo | null;
  imageRequestLabel(req: ImageRequestInfo): string;
  openImageViewer(items: readonly ViewerImage[], idx: number, info: Readonly<Record<string, unknown>>): void;
  stopGeneration(): void;
  retryGeneration(idx: number): unknown;
  continueGeneration(): unknown;
  resumeAfterError(idx: number): unknown;
  isDiffEditorEnabled(): boolean;
  hasDiffFiles(msg: DisplayedMessage): boolean;
  diffFilesFor(msg: DisplayedMessage, idx: number): readonly ChangedFile[];
  onDiffRowClick(idx: number, file: ChangedFile): unknown;
  downloadOneFile(path: string): void;
  downloadAllFilesAsZip(paths: readonly string[]): unknown;
  metricsTooltip(m: MessageMetrics): string;
  fmtElapsed(sec: number): string;
  thinkingTokensOf(m: MessageMetrics): number;
  fmtThinkingTokens(m: MessageMetrics): string;
  cachePctOf(m: MessageMetrics): number;
  cacheTitle(m: MessageMetrics): string;
  kvDimClass(pct: number): string;
  fmtKvCache(m: MessageMetrics): string;
  copyAssistantMessage(content: string | null | undefined): unknown;
  openRunDetails(msg: DisplayedMessage): void;
  speakMessage(idx: number, text: string | null | undefined): void;
  toolLimitLabel(stats: LoopStats | null | undefined): string;
}

interface NoticeCompaction {
  chatId: string | null;
  state: string;
  since?: number;
  reason?: string;
}

/** What the list also reads on the legacy app: virtual window, turn status. */
export interface ListContext extends MessageContext {
  readonly visibleMessages: readonly MessageEntry[];
  readonly vsTopPad: number;
  readonly vsBotPad: number;
  readonly isThinking: boolean;
  readonly statusText: string;
  /** The status text is a reconnection attempt of the stream request. */
  readonly reconnecting: boolean;
  readonly compactionNotice: NoticeCompaction | null;
  readonly currentChatId: string | null;
  manualCompress(): unknown;
}
