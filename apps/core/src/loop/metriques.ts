// SPDX-License-Identifier: MIT
/** apps/core/src/loop/metriques.ts — metrics of a run for the bubble and the message: speeds, input and output tokens, thinking share. */
import { arrondiPy } from "@elpis/common";
import type { Dict } from "@elpis/common";

import type { ReportedTimings } from "../llm/usage";

/** What the final answer measured over the run; the counts are the run's totals. */
export interface MetricsInput {
  readonly usage: {
    readonly prompt_tokens: number;
    readonly completion_tokens: number;
    readonly cache_read_input_tokens: number;
    readonly cache_creation_input_tokens: number;
    readonly tool_input_tokens: number;
  };
  /** The `timings` of the last reply of the engine. */
  readonly timings: ReportedTimings;
  readonly model: string;
  readonly thinking: string;
  readonly thinking_tokens: number;
  readonly thinking_tokens_estimated: boolean;
}

/** Tokens per second of one side of the stream: from the per-token duration, else from the count over the duration. */
function speed(perTokenMs: number | undefined, ms: number | undefined, n: number | undefined): number {
  if (perTokenMs !== undefined && perTokenMs > 0) return 1000 / perTokenMs;
  if (ms !== undefined && n !== undefined && ms > 0) return n / (ms / 1000);
  return 0;
}

/** Speeds, output split into thinking and answer (thinking ⊆ output), truncation flags, cache and tools share of the input. */
export function calculateMetrics(meta: MetricsInput, totalDuration: number): Dict {
  const { usage } = meta;
  const { timings } = meta;
  const completion = usage.completion_tokens;
  const readSpeed = speed(timings.promptPerTokenMs, timings.promptMs, timings.promptN);
  let writeSpeed = speed(timings.predictedPerTokenMs, timings.predictedMs, timings.predictedN);
  if (writeSpeed === 0 && totalDuration > 0 && completion > 0) writeSpeed = completion / totalDuration;
  let thinkTokens = Math.max(0, meta.thinking_tokens);
  if (completion !== 0) thinkTokens = Math.min(thinkTokens, Math.trunc(completion));
  const out: Dict = {
    duration: arrondiPy(totalDuration, 2),
    input_tokens: usage.prompt_tokens,
    output_tokens: completion,
    thinking_tokens: thinkTokens,
    response_tokens: Math.max(0, Math.trunc(completion) - thinkTokens),
    thinking_tokens_estimated: meta.thinking_tokens_estimated,
    read_tps: arrondiPy(readSpeed, 1),
    write_tps: arrondiPy(writeSpeed, 1),
    model: meta.model,
    thinking: meta.thinking,
    finish_reason: "",
    truncated: false,
    truncated_in_think: false,
  };
  for (const k of ["cache_read_input_tokens", "cache_creation_input_tokens", "tool_input_tokens"] as const)
    if (usage[k] > 0) out[k] = Math.trunc(usage[k]);
  return out;
}
