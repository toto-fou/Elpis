// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/admin-metrics.ts — console › Activity: the measures of a period slot by slot, their split by account, origin, model or tool, the last ten minutes, the scrape token and the reset. */
import { z } from "zod";

import { entier, horodatage } from "./commun";

/** Cause of a failed tool call, set when the call is recorded: invalid request, refused by a rule, unavailable service, timeout, internal error, unrecognised cause. */
export const TOOL_FAILURE_CAUSES = [
  "invalid",
  "rule",
  "unavailable",
  "timeout",
  "internal",
  "unknown",
] as const;
export type ToolFailureCause = (typeof TOOL_FAILURE_CAUSES)[number];

/** Why the engine failed to answer; `interrupted`: cut off after its first words. */
export const REPLY_FAILURE_CAUSES = [
  "context_overflow",
  "invalid_request",
  "forbidden",
  "rate_limited",
  "refused",
  "loading",
  "unreachable",
  "timeout",
  "interrupted",
  "unknown",
] as const;
export type ReplyFailureCause = (typeof REPLY_FAILURE_CAUSES)[number];

/** Length of a slot. */
export const METRICS_STEPS = ["hour", "day", "week"] as const;
export type MetricsStep = (typeof METRICS_STEPS)[number];
/** Days a period can hold. */
export const METRICS_DAYS = 366;

/** What the measures can be kept to, several at once, and split by. */
export const METRICS_DIMENSIONS = ["user", "origin", "model", "tool"] as const;
export type MetricsDimension = (typeof METRICS_DIMENSIONS)[number];

/** Who asked the model: a conversation, a sub-agent, a routine, the compaction of a context, a title, a picture. */
export const METRICS_ORIGINS = [
  "chat",
  "subagent",
  "routine",
  "compaction",
  "title",
  "image",
  "other",
] as const;

export const METRICS_MEASURES = [
  "users",
  "logins",
  "chats",
  "chats_active",
  "chats_archived",
  "messages",
  "messages_per_chat",
  "messages_kept",
  "tokens",
  "cache_read",
  "cache_written",
  "uncached",
  "thinking",
  "answer",
  "off_hours",
  "routines",
  "routines_ok",
  "routines_failed",
  "routines_missed",
  "minutes_skipped",
  "replies",
  "replies_ok",
  "replies_stopped",
  "replies_limited",
  "replies_failed",
  "speed",
  "duration_avg",
  "duration_p50",
  "duration_p75",
  "duration_p95",
  "duration_p99",
  "model_loads",
  "cache_share",
  "cache_served",
  "calls",
  "calls_ok",
  "commands_failed",
  "calls_failed",
  "call_duration",
  "call_time",
  "calls_by_tool",
  "failures_by_tool",
  "files",
  "write_duration",
  "runs",
  "runs_by_origin",
  "runs_failed",
  "runs_stopped",
  "run_duration",
  "context_freed",
  "cpu",
  "cpu_max",
  "memory",
  "disk",
  "database",
  "containers",
  "containers_memory",
  "app_memory",
  "app_replies",
  "app_routines",
  "app_files",
  "app_threads",
  "app_tabs",
  "app_terminals",
  "app_tasks",
  "app_wal",
] as const;
export type MetricsMeasure = (typeof METRICS_MEASURES)[number];

/** `null`: nothing measured. */
const amount = z.number().nullable();
const series = z.object({ total: amount, slots: z.array(amount) });

const figures = z.partialRecord(z.enum(METRICS_MEASURES), amount);
const slotsOfEach = z.partialRecord(z.enum(METRICS_MEASURES), z.array(amount));

/** `slots`: start of each slot on the clock of the console (`2026-12-30T14`, `2026-12-30` for a day or a week, the first week cut to the period), of which `elapsed` have begun; `start`: when the first begins; `timezone`: that of the clock; `since`: first moment measured. A measure is `null` when the filter does not apply to it; `parts`: the same by cause, extension, tool or origin. `before`: those to compare, over the period before, its totals stopping where a period in progress has come to. Durations are in seconds, shares in %. */
export const metricsSeriesSchema = z.object({
  slots: z.array(z.string()),
  elapsed: entier,
  start: horodatage,
  timezone: z.string(),
  since: horodatage.nullable(),
  accounts: entier,
  memory_mb: z.number(),
  disk_mb: z.number(),
  business: z.object({ start: entier, end: entier, days: z.array(entier) }),
  measures: z.partialRecord(
    z.enum(METRICS_MEASURES),
    series.extend({ parts: z.record(z.string(), series).optional() }).nullable(),
  ),
  before: z.partialRecord(z.enum(METRICS_MEASURES), series.nullable()).optional(),
});

export type MetricsSeries = z.infer<typeof metricsSeriesSchema>;

/** The first rows by the first measure asked; `server`: that of a tool, empty when it is built in; `slots`: each measure slot by slot, when asked for; `others`: the `count` rows left out, together. */
export const metricsSplitSchema = z.object({
  rows: z.array(
    z.object({
      key: z.string(),
      label: z.string(),
      server: z.string(),
      values: figures,
      slots: slotsOfEach.optional(),
    }),
  ),
  others: z.object({ count: entier, values: figures, slots: slotsOfEach.optional() }).nullable(),
});

export type MetricsSplit = z.infer<typeof metricsSplitSchema>;

/** Upper ends, in seconds, of the stretches replies are counted in; the last stretch has none. */
export const DURATION_BOUNDS = [1, 2, 5, 10, 20, 30, 60, 120] as const;

/** How long the model takes: `runs`, one in `every`, by what they read; `durations`: replies in each stretch of `DURATION_BOUNDS`. */
export const metricsDurationsSchema = z.object({
  runs: z.array(
    z.object({
      id: z.string(),
      username: z.string(),
      kind: z.string(),
      model: z.string(),
      input_tokens: entier,
      seconds: z.number(),
      tool_calls: entier,
    }),
  ),
  every: entier,
  durations: z.array(entier),
});
export type MetricsDurations = z.infer<typeof metricsDurationsSchema>;

const points = z.array(amount);
/** The chat process as the console reads it: its gauges and the runs in progress. */
export const liveMainSchema = z.object({
  started_at: horodatage,
  points: z.object({
    replies: points,
    subagents: points,
    routines: points,
    tabs: points,
    terminals: points,
    tasks: points,
    memory: points,
    files: points,
    threads: points,
  }),
  runs: z.array(
    z.object({
      id: z.string(),
      kind: z.string(),
      user_id: entier.nullable(),
      model: z.string(),
      engine: z.string(),
      started_at: horodatage,
    }),
  ),
});

/** The last ten minutes, a point every `step` seconds and the latest at the end; memory in MB, disk in MB/s; `memory_mb`: the whole memory. `main`: `null` when the chat process does not answer. */
export const metricsLiveSchema = z.object({
  step: entier,
  started_at: horodatage,
  memory_mb: z.number(),
  machine: z.object({ cpu: points, memory: points, disk_read: points, disk_write: points }),
  main: liveMainSchema.nullable(),
  usernames: z.record(z.string(), z.string()),
});

export type MetricsLive = z.infer<typeof metricsLiveSchema>;

export const scrapeTokenSchema = z.object({ configured: z.boolean(), token: z.string().nullable() });
/** `generate` (default) makes a token, `revoke` takes it away. */
export const scrapeTokenBodySchema = z.object({ action: z.enum(["generate", "revoke"]).optional() });

/** A field it does not know refuses the reset: it would empty more than asked. */
export const metricsPurgeBodySchema = z.strictObject({
  targets: z.array(z.enum(["usage_events", "metric_events", "tool_call_metrics"])).min(1),
  dry_run: z.boolean().default(true),
});
/** Rows of each table: found by a dry run, deleted otherwise. */
export const metricsPurgeSchema = z.object({ rows: z.record(z.string(), entier) });
