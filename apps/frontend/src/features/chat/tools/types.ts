// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/tools/types.ts — shapes read by the tool segment components (steps, groups, sub-agents, tasks). */
import type { BilanTache } from "@elpis/contracts";

export interface CompactionStats {
  tokens_before?: number;
  tokens_after?: number;
  tokens_saved?: number;
  messages_before?: number;
  messages_after?: number;
  ratio?: number;
  turns_compressed?: number;
  duration_ms?: number;
  model_used?: string;
  path?: string;
  had_previous_summary?: boolean;
  new_state?: { summary_xml?: string | null } | null;
}

interface LogLineTool {
  level: string;
  message: string;
}

export interface ToolStep {
  name: string;
  status?: string;
  callId?: string | null;
  startedAt?: number;
  /** Start of a compaction step (ms), for its elapsed-time clock. */
  started_at?: number;
  seg?: number;
  _kind?: string;
  _is_error?: boolean;
  thinking?: string | null;
  thinkingOpen?: boolean;
  thinkingMs?: number | null;
  resultLength?: number | null;
  args?: Readonly<Record<string, unknown>> | null;
  result?: unknown;
  durationMs?: number | null;
  progress?: number;
  progressInfo?: { pct: number | null; message?: string | null } | null;
  logs?: readonly LogLineTool[] | null;
  turns?: number;
  pct?: number;
  reasonLabel?: string | null;
  stats?: CompactionStats | null;
  est_ms?: number;
  path?: string;
  reason?: string;
  threshold?: number;
  ctx_size?: number;
  model?: string;
  shellOut?: string | null;
  shellDone?: boolean;
  shellRc?: number | null;
  shellMs?: number;
  shellLiveTruncated?: boolean;
  /** The call waits for the user's approval. */
  approvalPending?: boolean;
  /** Refused by the user or a rule, said before its result comes. */
  denied?: boolean;
}

interface DisplayedStep {
  step: ToolStep;
  flat: number;
  shell: boolean;
}

interface ToolPill {
  name: string;
  count: number;
  icon: string;
}

export interface ShellConsoleMeta {
  n: number;
  running: boolean;
  title: string;
  chip: string;
  dot: string;
  truncated: boolean;
}

export interface SegmentGroup {
  gi: number;
  text: string;
  steps: readonly ToolStep[];
  disp: readonly DisplayedStep[];
  nTools: number;
  nComp: number;
  pills: { pills: readonly ToolPill[]; extraCount: number };
  running: boolean;
  shellRuns: readonly { step: ToolStep; flat: number }[];
  shellMeta: ShellConsoleMeta | null;
}

/** UI fields of a message read by the segments (set by `setMsgUi`). */
export interface ToolMessage {
  _segsOpen?: Readonly<Record<number, boolean>> | null;
  _activeToolStep?: number | null;
  _compactOpen?: boolean;
}

export type MessageUiPatch = Readonly<Record<string, unknown>>;

export interface SubAgentRun {
  id?: string | null;
  /** `task` call that started it (thread line, agent window). */
  callId?: string | null;
  agent?: string;
  label?: string | null;
  depth?: number;
  state?: string;
  /** Context occupancy of the agent (last request), shown apart from its consumption. */
  tokens?: number | null;
  progress?: { step?: number; max_steps?: number | null } | null;
  steps_total?: number | null;
  /** Consumption reported by the engine, summed over its requests: input (cached part included), output (reasoning included). */
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_tokens?: number | null;
  /** Measured reasoning tokens (final step, persisted run); absent on old runs. */
  think_tokens?: number | null;
  transcript?: readonly unknown[] | null;
  cancelRequested?: boolean;
  /** Harness block validated on receipt; absent on old runs. */
  harness?: BilanTache | null;
  prompt?: string | null;
  result?: string | null;
  duration_ms?: number | null;
  /** Launch timestamp (live): clock of the line and the panel. */
  startedAt?: number;
  /** Started in the background (`task(background=true)`): it survives the turn, its state follows its job. */
  background?: boolean;
  job_id?: string | null;
}

export interface SessionTask {
  content: string;
  status: string;
  priority?: string;
}
