// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/core/links.ts — links between the chat core parts: shared state and the table of cross functions, filled by `setupChat` and resolved at call time. */
import type { ResumeReveil } from "@elpis/contracts";

import type { MarkdownEngine } from "../render/markdown.ts";
import type { ChatState, StreamState, QuestionAsk } from "./state.ts";
import type { StreamParts } from "./stream-render.ts";
import type { ChatContext, StreamData, ChatMessageData, Dict, ChatRootRefs } from "./types.ts";

/** Voice hooks (module of the FUNCTIONS session), called by the stream. */
interface VoiceHooks {
  onAssistantStart(continuation: boolean): void;
  onAssistantStream(text: string): void;
  onAssistantToolStream(text: string): void;
  onAssistantFinal(text: string, cut: boolean): void;
  stopDictation(): void;
  cancelVoice(): void;
}

export interface DisplayedEntry {
  idx?: number;
  msg: ChatMessageData;
}

export interface GenerationStatus {
  generation_running?: boolean;
  resumable?: boolean;
  run_id?: string;
  /** Start of the run and server time at the reply, in seconds (server clock). */
  started_at?: number | null;
  server_now?: number;
  base_count?: number;
  is_continue?: boolean;
  user_message?: string;
  image_request?: Dict | null;
}

/** Functions of one part called by another (resolved at call time). */
export interface ChatLinks {
  getStreamMsgs(): ChatMessageData[];
  streamIdx(msgs: readonly ChatMessageData[]): number;
  patch(idx: number, patch: Dict): void;
  setMsgUi(entry: DisplayedEntry | null | undefined, patch: Dict): void;
  scrollToBottom(force?: boolean): void;
  vsEnsureTail(): void;
  stopThinkFlush(): void;
  stopPreContentFlush(): void;
  flushPreContentBuf(force?: boolean): void;
  flushThinkBuf(): void;
  stopStreamFlush(): void;
  armStreamFlush(): void;
  receiveBody(text: string): void;
  receiveThinking(text: string): void;
  receiveNarration(text: string): void;
  abandonStream(parts: StreamParts): void;
  applyPreRender(cur: ChatMessageData, text: string): Dict;
  applyStreamRender(cur: ChatMessageData, text: string): Dict;
  freezeBody(cur: ChatMessageData, content: string): Dict;
  flushShellPend(): void;
  armShell(): void;
  shellFoldPend(st: { shellOut?: string | null }, pend: { chunk: string }): string;
  seedLiveCtx(): void;
  clearLiveCtx(): void;
  getCtxSize(): number;
  ctxGaugeApplicable(): boolean;
  markRunActive(chatId: unknown): void;
  markRunDone(chatId: unknown): void;
  stopFollowRun(): void;
  followRun(chatId: unknown, opts?: { silent?: boolean }): void;
  setFollowBubble(on: boolean): void;
  reattachOrFollow(chatId: string, wake?: ResumeReveil): Promise<void>;
  handleStreamEvent(data: StreamData): Promise<void>;
  doGenerate(continuation: boolean): Promise<void>;
  generateResponse(): Promise<void>;
  sendMessage(): Promise<void>;
  /** Secrets chosen on a new chat, sent with its first turn (`null`: the whole server set stays). */
  pendingSecrets(): number[] | null;
  sentSecrets(chatId: string): void;
  stopGeneration(): void;
  closeToolStreamsFor(chatId: string | null): void;
  purgeToolStreams(chatId: string): void;
  clearToolStreams(): void;
  cancelAllToolStreams(): void;
  finalizeAllToolStreams(chatId?: string): Promise<void>;
  handleToolCallDelta(data: StreamData, chatId: string, withoutOpening: boolean): Promise<void>;
  finalizeToolStream(
    data: StreamData,
    chatId: string,
    o: { resultStr?: unknown; finalContent: string | null; disk: unknown },
  ): Promise<{ handled: boolean; ok?: boolean; path?: string; preSnapshot?: string | null }>;
  resetToolStreamsForIter(chatId: string, iter: unknown): Promise<void>;
  noteDeltaStatus(data: StreamData, idx: number): void;
  forgetDeltaNames(iter: unknown): void;
  resetDeltaStatus(): void;
  forgetDeltaLabel(): void;
  refreshCompressionState(): Promise<void>;
  manualCompress(): Promise<void>;
  estimateCompressionMs(path: string): number;
  recordCompressionDuration(path: string, ms: number): void;
  startCompressionTick(idx: number): void;
  stopCompressionTick(): void;
  loadChatsList(): Promise<void>;
  loadChat(id: string, opts?: { force?: boolean; noAttach?: boolean }): Promise<void>;
  loadAvailableModels(): Promise<void>;
  loadLlmConnectors(): Promise<void>;
  resetAskUser(): void;
  openAskUser(items: QuestionAsk[]): void;
  normalizeAskUser(raw: unknown): QuestionAsk[] | null;
  flashRenamedTitle(entry: { _renamed?: boolean } | undefined): void;
  mergeFilesChanged(idx: number, files: unknown): void;
  extractAndStoreDiffStats(idx: number, path: string, resultStr: unknown): void;
  recordDiffForMessage(idx: number, path: string, before: string | null): void;
  relPath(p: string): string;
  prefetchSandboxFile(path: string): Promise<string | null>;
  thinkingTitle(text: string): string;
  voice(): VoiceHooks;
  imageInitialProgress(req: unknown): unknown;
  imageGenFor(msgs: readonly unknown[]): Dict | null;
  cleanSamplingOverride(): unknown;
  thinkingBudget(): unknown;
  excludedNames(): string[];
  pinnedServers(): { id?: unknown; name?: string; type?: string; shared?: boolean }[];
  pinnedSkillNames(): string[];
  clearPinnedSkills(): void;
  cancelPendingChatSearch(): void;
  resetDiffCardState(): void;
  autoResize(): void;
}

/** Core parts: root refs, context, state, stream state, Markdown engine and links. */
export interface ChatCore {
  readonly r: ChatRootRefs;
  readonly ctx: ChatContext;
  readonly e: ChatState;
  readonly f: StreamState;
  readonly md: MarkdownEngine;
  readonly l: ChatLinks;
}
