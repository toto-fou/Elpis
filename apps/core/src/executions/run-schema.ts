// SPDX-License-Identifier: MIT
/** apps/core/src/executions/run-schema.ts — what the executions code reads: engine timings (RELAYED report), the columns of `runs`, `usage_events` and `tool_call_metrics` it computes with (STORE rows), and the tool calls kept in a chat's history (RELAYED, read item by item). */
import { readEach } from "@elpis/common";
import { z } from "zod";

/** `timings` of an engine reply; only the two durations are read, and only finite numbers count. */
export const timingsSchema = z.object({
  prompt_ms: z.number().nullish(),
  predicted_ms: z.number().nullish(),
});

/** An integer column: a JS number, or a bigint on PostgreSQL beyond the safe range. */
const whole = z.union([z.number(), z.bigint()]).transform(Number);
/** A REAL column of a run as `getRun` serves it (whole values come wrapped as `{ valeur }` by `lignePy`) or as the database returns it. */
const real = z.union([z.number(), z.object({ valeur: z.number() }).transform((f) => f.valeur)]);

/** The columns of a `runs` row that the ownership check and the timeline read. */
export const runViewSchema = z.object({
  id: z.string(),
  user_id: z
    .union([z.number(), z.bigint()])
    .nullable()
    .transform((v) => (v === null ? null : Number(v))),
  chat_id: z.string().nullable(),
  kind: z.string(),
  status: z.string(),
  started_at: real,
  ended_at: real.nullable(),
});
export type RunView = z.infer<typeof runViewSchema>;

export const usageTimesSchema = z.object({ ts: z.number(), duration_ms: whole });
export const toolTimesSchema = z.object({
  call_id: z.string().nullable(),
  started_at: z.number().nullable(),
  ts: z.number(),
  duration_ms: whole,
});

const toolCallSchema = z.object({
  id: z.string().nullish(),
  function: z.object({ name: z.string().nullish(), arguments: z.unknown().optional() }).nullish(),
});
export const historyEntrySchema = z.object({
  role: z.string().nullish(),
  tool_calls: z.array(z.unknown()).nullish(),
  tool_call_id: z.string().nullish(),
  content: z.unknown().optional(),
});
type ToolCall = z.infer<typeof toolCallSchema>;

/** The calls of an assistant entry of the history that parse. */
export function readToolCalls(calls: readonly unknown[]): ToolCall[] {
  return readEach(toolCallSchema, calls, "[executions] timeline tool call");
}
