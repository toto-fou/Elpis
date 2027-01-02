// SPDX-License-Identifier: MIT
/** packages/contracts/src/stream-events.gen.ts — NDJSON event registry; TS is its source. */

export const STREAM_EVENTS = {
  mode: "what the turn is preparing: its tools, its reasoning",
  iteration: "start of an iteration of the loop",
  thinking_token: "reasoning token",
  thinking_content: "complete reasoning, reconciled",
  content_token: "token of the answer",
  content_replace: "displayed text replaced (final clean-up)",
  tool_call: "tool call decided",
  tool_call_delta: "arguments of a call being generated",
  tool_result: "result of a tool",
  tool_done: "call of a batch over, before the results of the batch",
  tool_progress: "progress of a tool",
  approval_request: "action waiting for the user's approval",
  approval_result: "answer to an action waiting for approval",
  tool_log: "log of a tool",
  tool_limit: "iteration cap reached",
  tool_history_partial: "partial history of the tools",
  shell_output: "live output of a shell command",
  task_step: "step of a subagent",
  todo_updated: "task list updated",
  annotation_frame: "annotated screenshot (vision, desktop)",
  prompt_progress: "progress of the prompt prefill",
  decode_progress: "tokens generated and speed reported by the engine",
  kv_cache: "occupation of the KV cache",
  compression_start: "context compaction started",
  compression_done: "context compaction finished",
  compression_capped: "compaction capped",
  compression_state: "compaction state, persisted by the route",
  prune_state: "state of the context pruning",
  llm_user_suffix: "suffix added to the user's message",
  queue_status: "model being loaded by the engine",
  queue_cleared: "model ready: its load state is cleared",
  title: "title of the chat, set as soon as it arrives",
  image_progress: "progress of an image generation (queue, computing)",
  image: "generated images (references)",
  image_error: "failure of an image generation (code, message)",
  info: "information",
  notice: "notice shown in the chat",
  warning: "warning",
  error: "error",
  log: "log line (model loaded…)",
  final: "end of the turn: answer, metrics",
  ping: "connection kept alive",
  run_started: "start of the replayed run",
  replay_done: "end of the replay, live from here",
  run_end: "end of the run",
  run_lost: "run not found (worker restarted)",
  journal_truncated: "log full: only the structuring events follow",
  session_expired: "session expired during the stream",
} as const;

export type StreamEventType = keyof typeof STREAM_EVENTS;

export const STREAM_EVENT_TYPES = Object.keys(STREAM_EVENTS) as readonly StreamEventType[];

/** Émis par la boucle agentique et ses outils (contrat figé par les goldens). */
export const LOOP_EVENTS: ReadonlySet<StreamEventType> = new Set<StreamEventType>([
  "mode",
  "iteration",
  "thinking_token",
  "thinking_content",
  "content_token",
  "content_replace",
  "tool_call",
  "tool_call_delta",
  "tool_result",
  "tool_done",
  "tool_progress",
  "approval_request",
  "approval_result",
  "tool_log",
  "tool_limit",
  "tool_history_partial",
  "shell_output",
  "task_step",
  "todo_updated",
  "annotation_frame",
  "prompt_progress",
  "decode_progress",
  "kv_cache",
  "compression_start",
  "compression_done",
  "compression_capped",
  "compression_state",
  "prune_state",
  "llm_user_suffix",
  "info",
  "notice",
  "warning",
  "error",
]);

/** Émis sans lecteur dans l'interface du chat (`compression_state` est lu par la route). */
export const NOT_DISPLAYED: ReadonlySet<StreamEventType> = new Set<StreamEventType>([
  "tool_limit",
  "tool_history_partial",
  "compression_state",
  "prune_state",
  "llm_user_suffix",
  "log",
  "journal_truncated",
]);

export function isStreamEventType(type: unknown): type is StreamEventType {
  return typeof type === "string" && Object.hasOwn(STREAM_EVENTS, type);
}
