// SPDX-License-Identifier: MIT
/** apps/core/src/observability/measures.ts — what the metrics pages show: the tables read hour by hour, and what each measure takes from their rows, slot by slot or by account, origin, model and tool. */
import { setImmediate as othersFirst } from "node:timers/promises";

import { DURATION_BOUNDS, METRICS_DIMENSIONS, METRICS_ORIGINS, REPLY_FAILURE_CAUSES } from "@elpis/contracts";
import type {
  metricsDurationsSchema,
  metricsSeriesSchema,
  metricsSplitSchema,
  MetricsDimension,
  MetricsMeasure,
} from "@elpis/contracts";
import { castFloat, castInt, jsonGet } from "@elpis/db";
import type { Dialecte, Executeur, Valeur } from "@elpis/db";
import type { z } from "zod";

import { storedCount, storedFigure, storedLabel } from "./figures-schema";
import { businessHours, HOUR } from "./period";
import type { Period } from "./period";

type Series = z.infer<typeof metricsSeriesSchema>["measures"];
type Split = z.infer<typeof metricsSplitSchema>;

/** Values the figures are kept to, all at once. */
export type MetricsFilter = Readonly<Partial<Record<MetricsDimension, Valeur>>>;
const filtersOf = (filter: MetricsFilter): [MetricsDimension, Valeur][] =>
  METRICS_DIMENSIONS.flatMap((by) => (filter[by] === undefined ? [] : [[by, filter[by]]]));

/** A row as read: the hour of the clock since 1970, the part it belongs to, the figures of its table. */
type Row = Readonly<Record<string, unknown>> & { readonly hour: number; readonly part: string };

interface Table {
  readonly from: string;
  /** Column of the time. */
  readonly at: string;
  readonly where?: string;
  /** Condition that asking for an origin replaces. */
  readonly unlessOrigin?: string;
  /** Figures by name: aggregates of an hour, or those of each row when `raw`. */
  readonly figures: Readonly<Record<string, string>>;
  readonly raw?: true;
  /** What the rows of an hour are told apart by: the cause of a failure, an extension, an account to count once. */
  readonly part?: string;
  readonly dimensions: Readonly<Partial<Record<MetricsDimension, string>>>;
  /** Condition keeping to a tool rows that have none of their own. */
  readonly usingTool?: string;
}

const when = (condition: string, what = "1"): string => `SUM(CASE WHEN ${condition} THEN ${what} ELSE 0 END)`;
const lowest = (a: string, b: string): string => `(CASE WHEN ${a} < ${b} THEN ${a} ELSE ${b} END)`;
const quoted = (words: readonly string[]): string => words.map((w) => `'${w}'`).join(", ");

const ORIGIN =
  "CASE WHEN source = 'webhook' THEN 'routine' WHEN source = 'compression' THEN 'compaction' " +
  `WHEN source = 'image_prompt' THEN 'image' WHEN source IN (${quoted(METRICS_ORIGINS)}) THEN source ELSE 'other' END`;
/** Why a reply failed, `''` when it did not; an engine cut off after its first words leaves no kind. */
const REPLY_CAUSE =
  "CASE WHEN status IN ('ok', 'cancelled', 'tool_limit') THEN '' " +
  `WHEN error_kind IN (${quoted(REPLY_FAILURE_CAUSES)}) THEN error_kind ` +
  "WHEN status = 'aborted' AND error_kind = '' THEN 'interrupted' ELSE 'unknown' END";
/** Why a run failed, `''` when it did not or still runs; one the application left behind as it stopped is lost. */
export const RUN_CAUSE = `CASE WHEN status = 'running' THEN '' WHEN status IN ('lost', 'timeout') THEN status ELSE ${REPLY_CAUSE} END`;
export const RUN_FAILED = "status NOT IN ('ok', 'running', 'cancelled', 'tool_limit')";
/** A lost run is closed a day later or more: nobody knows how long it lasted. */
const RUN_TIMED = "ended_at IS NOT NULL AND status <> 'lost'";
/** Why a tool call failed, `''` when it did not; the status tells it for the rows older than the `cause` column. */
export const TOOL_CAUSE =
  "CASE WHEN cause <> '' THEN cause WHEN status = 'timeout' THEN 'timeout' WHEN status = 'blocked' THEN 'invalid' " +
  "WHEN status = 'success' OR error_code <> '' OR COALESCE(exit_code, 0) <> 0 THEN '' ELSE 'unknown' END";
const READ_FROM_CACHE = lowest("cache_read_tokens", "input_tokens");
const RUN_OF_CALL = (column: string): string =>
  `(SELECT runs.${column} FROM runs WHERE runs.id = tool_call_metrics.run_id)`;
const USED_BY_RUN = "EXISTS (SELECT 1 FROM tool_call_metrics WHERE run_id = runs.id AND tool_name = ?)";

/** Gauges of the samples, by measure. */
const GAUGES = {
  chats_active: "chats_active",
  messages_kept: "messages_kept",
  cpu: "host_cpu",
  cpu_max: "host_cpu_max",
  memory: "host_memory_mb",
  disk: "host_disk_mb",
  database: "database_mb",
  containers: "sandboxes",
  containers_memory: "sandboxes_memory_mb",
  app_memory: "proc_rss_mb",
  app_replies: "proc_active_chat_tasks",
  app_routines: "proc_routine_tasks",
  app_files: "proc_num_fds",
  app_threads: "proc_num_threads",
  app_tabs: "proc_sse_clients",
  app_terminals: "proc_pty_terminals",
  app_tasks: "proc_bg_tasks",
  app_wal: "proc_sqlite_wal_mb",
} as const satisfies Partial<Record<MetricsMeasure, string>>;

function tablesOf(d: Dialecte) {
  const tag = (key: string): string => jsonGet("tags_json", key, d);
  const usage = { from: "usage_events", at: "ts" };
  const accounts = { user: "user_id", origin: ORIGIN, model: "model" };
  const event = (type: string, more: Partial<Table> = {}): Table => ({
    from: "metric_events",
    at: "created_at",
    where: `event_type = '${type}'`,
    figures: { n: "COUNT(*)", value: "SUM(value)" },
    dimensions: { user: "user_id" },
    ...more,
  });
  const calls = {
    from: "tool_call_metrics",
    at: "ts",
    figures: {
      n: "COUNT(*)",
      failed: when(`(${TOOL_CAUSE}) <> ''`),
      commands: when(`(${TOOL_CAUSE}) = '' AND COALESCE(exit_code, 0) <> 0`),
      ms: when(`(${TOOL_CAUSE}) = ''`, "duration_ms"),
      spent_ms: "SUM(duration_ms)",
      server: "MAX(server_name)",
    },
    dimensions: {
      user: "user_id",
      origin: RUN_OF_CALL("kind"),
      model: RUN_OF_CALL("model"),
      tool: "tool_name",
    },
  };
  const runs = {
    from: "runs",
    at: "started_at",
    figures: {
      n: "COUNT(*)",
      failed: when(RUN_FAILED),
      stopped: when("status = 'cancelled'"),
      ended: when(RUN_TIMED),
      seconds: when(RUN_TIMED, "ended_at - started_at"),
    },
    dimensions: { user: "user_id", origin: "kind", model: "model" },
    usingTool: USED_BY_RUN,
  };
  return {
    usage: {
      ...usage,
      figures: {
        n: "COUNT(*)",
        messages: when("source = 'chat'"),
        ok: when("status = 'ok'"),
        stopped: when("status = 'cancelled'"),
        limited: when("status = 'tool_limit'"),
        input: "SUM(input_tokens)",
        output: "SUM(output_tokens)",
        cache_read: `SUM(${READ_FROM_CACHE})`,
        cache_written: `SUM(${lowest("cache_creation_tokens", `(input_tokens - ${READ_FROM_CACHE})`)})`,
        thinking: `SUM(${lowest("thinking_tokens", "output_tokens")})`,
        reported: "SUM(cache_reported_calls)",
        served: "SUM(cache_hit_calls)",
      },
      part: REPLY_CAUSE,
      dimensions: accounts,
    },
    people: {
      ...usage,
      unlessOrigin: "source = 'chat'",
      figures: { n: "COUNT(*)" },
      part: "user_id",
      dimensions: accounts,
    },
    talks: {
      ...usage,
      where: "source = 'chat'",
      figures: { n: "COUNT(*)" },
      part: "origin_id",
      dimensions: accounts,
    },
    durations: {
      ...usage,
      where: "path = 'tools' AND status = 'ok' AND duration_ms > 0",
      figures: { ms: "duration_ms" },
      raw: true,
      dimensions: accounts,
    },
    runs: { ...runs, unlessOrigin: "(parent_id || '') = ''" },
    origins: { ...runs, part: "kind" },
    writing: {
      from: "runs",
      at: "started_at",
      where: "decode_ms > 0",
      figures: { tokens: "SUM(output_tokens)", ms: "SUM(decode_ms)" },
      dimensions: { user: "user_id", origin: "kind", model: "model" },
    },
    calls: { ...calls, part: TOOL_CAUSE },
    tools: { ...calls, part: "tool_name" },
    routines: {
      from: "editor_routine_runs",
      at: "started_at",
      figures: {
        n: "COUNT(*)",
        ok: when("status = 'ok'"),
        failed: when("status = 'error'"),
        missed: when("status IN ('skipped', 'orphaned')"),
      },
      dimensions: { user: "owner_user_id", origin: "'routine'" },
    },
    logins: event("user_login"),
    created: event("new_chat"),
    archived: event("chat_archived"),
    skipped: event("scheduler_skip", { dimensions: {} }),
    loads: event("model_load", { dimensions: { user: "user_id", model: tag("model") } }),
    files: event("sandbox_write", { part: tag("ext") }),
    writes: event("code_write_time"),
    samples: event("proc_sample", {
      figures: Object.fromEntries(Object.values(GAUGES).map((g) => [g, castFloat(tag(g), d)])),
      raw: true,
      dimensions: {},
    }),
  } satisfies Record<string, Table>;
}

type TableName = keyof ReturnType<typeof tablesOf>;

interface Measure {
  readonly table: TableName;
  readonly value: (rows: readonly Row[]) => number | null;
  /** Its series also come part by part. */
  readonly parts?: true;
  /** Counts the parts of the rows: nothing to split. */
  readonly distinct?: true;
  /** The column it reads of the samples. */
  readonly gauge?: string;
  /** A level: over a period, the last one known. */
  readonly level?: true;
}

function numbers(rows: readonly Row[], figure: string): number[] {
  const read: number[] = [];
  for (const row of rows) {
    const n = storedFigure(row[figure], figure);
    if (n !== undefined) read.push(n);
  }
  return read;
}

const sum = (rows: readonly Row[], figure = "n"): number =>
  numbers(rows, figure).reduce((total, n) => total + n, 0);
const ratio = (part: number, all: number, scale = 1): number | null =>
  all > 0 ? (scale * part) / all : null;
const partsIn = (rows: readonly Row[]): number => new Set(rows.map((r) => r.part)).size;

const total = (table: TableName, figure = "n", more: Partial<Measure> = {}): Measure => ({
  table,
  value: (rows) => sum(rows, figure),
  ...more,
});
const share = (table: TableName, figure: string, of: string, scale = 1): Measure => ({
  table,
  value: (rows) => ratio(sum(rows, figure), sum(rows, of), scale),
});
const sorted = new WeakMap<readonly Row[], Float64Array>();
/** Seconds that `percent` % of the replies stay under; the rows are sorted once for all the percentiles. */
const percentile = (percent: number): Measure => ({
  table: "durations",
  value: (rows) => {
    const known = sorted.get(rows) ?? Float64Array.from(numbers(rows, "ms")).sort();
    sorted.set(rows, known);
    const at = known[Math.floor((known.length * percent) / 100)];
    return at === undefined ? null : at / 1000;
  },
});
const average = (gauge: keyof typeof GAUGES): Measure => ({
  table: "samples",
  gauge: GAUGES[gauge],
  value: (rows) => ratio(sum(rows, GAUGES[gauge]), numbers(rows, GAUGES[gauge]).length),
});
const highest = (gauge: keyof typeof GAUGES, more: Partial<Measure> = {}): Measure => ({
  table: "samples",
  gauge: GAUGES[gauge],
  value: (rows) => numbers(rows, GAUGES[gauge]).reduce<number | null>((m, n) => Math.max(m ?? n, n), null),
  ...more,
});

/** Whether an hour of the clock is outside the office hours. */
function offHours(): (hour: number) => boolean {
  const { start, end, days } = businessHours();
  return (hour) => {
    const day = Math.floor(hour / 24);
    // 1 January 1970 was a Thursday, day 4.
    return !days.includes(((day + 3) % 7) + 1) || hour - day * 24 < start || hour - day * 24 >= end;
  };
}

const MEASURES: Readonly<Record<MetricsMeasure, Measure>> = {
  users: { table: "people", value: partsIn, distinct: true },
  logins: total("logins"),
  chats: total("created"),
  chats_active: highest("chats_active"),
  chats_archived: total("archived", "value"),
  messages: total("usage", "messages"),
  messages_per_chat: { table: "talks", value: (rows) => ratio(sum(rows), partsIn(rows)), distinct: true },
  messages_kept: highest("messages_kept"),
  tokens: { table: "usage", value: (rows) => sum(rows, "input") + sum(rows, "output") },
  cache_read: total("usage", "cache_read"),
  cache_written: total("usage", "cache_written"),
  uncached: {
    table: "usage",
    value: (rows) => sum(rows, "input") - sum(rows, "cache_read") - sum(rows, "cache_written"),
  },
  thinking: total("usage", "thinking"),
  answer: { table: "usage", value: (rows) => sum(rows, "output") - sum(rows, "thinking") },
  off_hours: {
    table: "usage",
    value: (rows) => {
      const off = offHours();
      const late = rows.filter((r) => off(r.hour));
      return sum(late, "input") + sum(late, "output");
    },
  },
  routines: total("routines"),
  routines_ok: total("routines", "ok"),
  routines_failed: total("routines", "failed"),
  routines_missed: total("routines", "missed"),
  minutes_skipped: total("skipped", "value"),
  replies: total("usage"),
  replies_ok: total("usage", "ok"),
  replies_stopped: total("usage", "stopped"),
  replies_limited: total("usage", "limited"),
  replies_failed: {
    table: "usage",
    value: (rows) => sum(rows) - sum(rows, "ok") - sum(rows, "stopped") - sum(rows, "limited"),
    parts: true,
  },
  speed: share("writing", "tokens", "ms", 1000),
  duration_avg: {
    table: "durations",
    value: (rows) => ratio(sum(rows, "ms"), rows.length, 0.001),
  },
  duration_p50: percentile(50),
  duration_p75: percentile(75),
  duration_p95: percentile(95),
  duration_p99: percentile(99),
  model_loads: total("loads"),
  cache_share: share("usage", "cache_read", "input", 100),
  cache_served: share("usage", "served", "reported", 100),
  calls: total("calls"),
  calls_ok: {
    table: "calls",
    value: (rows) => sum(rows) - sum(rows, "failed") - sum(rows, "commands"),
  },
  commands_failed: total("calls", "commands"),
  calls_failed: total("calls", "failed", { parts: true }),
  call_duration: {
    table: "calls",
    value: (rows) => ratio(sum(rows, "ms"), sum(rows) - sum(rows, "failed"), 0.001),
  },
  call_time: { table: "calls", value: (rows) => sum(rows, "spent_ms") / 1000 },
  calls_by_tool: total("tools", "n", { parts: true }),
  failures_by_tool: total("tools", "failed", { parts: true }),
  files: total("files", "n", { parts: true }),
  write_duration: share("writes", "value", "n"),
  runs: total("runs"),
  runs_by_origin: total("origins", "n", { parts: true }),
  runs_failed: total("runs", "failed"),
  runs_stopped: total("runs", "stopped"),
  run_duration: share("runs", "seconds", "ended"),
  // What a summary leaves out of what it read.
  context_freed: {
    table: "usage",
    value: (rows) => {
      const read = sum(rows, "input");
      return ratio(read - sum(rows, "output") + sum(rows, "thinking"), read, 100);
    },
  },
  cpu: average("cpu"),
  cpu_max: highest("cpu_max"),
  memory: average("memory"),
  disk: highest("disk"),
  database: highest("database"),
  containers: highest("containers", { level: true }),
  containers_memory: highest("containers_memory", { level: true }),
  app_memory: highest("app_memory"),
  app_replies: highest("app_replies"),
  app_routines: highest("app_routines"),
  app_files: highest("app_files"),
  app_threads: highest("app_threads"),
  app_tabs: highest("app_tabs"),
  app_terminals: highest("app_terminals"),
  app_tasks: highest("app_tasks"),
  app_wal: highest("app_wal"),
};

/** What figures and lists are kept to. */
export interface FigureScope {
  readonly period: Period;
  readonly filter: MetricsFilter;
}

export interface MetricsRequest extends FigureScope {
  readonly measures: readonly MetricsMeasure[];
}

/** Condition keeping a table to a filter; `undefined`: it does not apply. */
function filterOn(t: Table, by: MetricsDimension): string | undefined {
  const column = t.dimensions[by];
  return column === undefined && by === "tool" ? t.usingTool : column && `${column} = ?`;
}

/** Rows of a table between two instants, kept to the filter: those a figure counts, or a list shows. */
function rowsBetween(
  t: Table,
  from: number,
  to: number,
  filter: MetricsFilter,
  everyOrigin = filter.origin !== undefined,
) {
  const kept = filtersOf(filter);
  const conditions = [
    `${t.at} >= ? AND ${t.at} < ?`,
    ...(t.where ? [t.where] : []),
    ...(t.unlessOrigin && !everyOrigin ? [t.unlessOrigin] : []),
    ...kept.map(([by]) => filterOn(t, by) ?? "1 = 0"),
  ];
  const values: Valeur[] = [from, to, ...kept.map(([, value]) => value)];
  return { conditions, values };
}

/** Conditions and values of a list of runs or of tool calls, the ones its figures count; `everyOrigin`: those started by another run too. */
export function listedRows(
  d: Dialecte,
  table: "runs" | "calls",
  { period, filter }: FigureScope,
  everyOrigin?: boolean,
): { conditions: string[]; values: Valeur[] } {
  return rowsBetween(tablesOf(d)[table], period.start, period.end, filter, everyOrigin);
}

/** Rows of a table over the period, told apart by `part`, a stretch at a time so that other requests pass in between. */
async function readRows(x: Executeur, t: Table, part: string, o: MetricsRequest): Promise<Row[]> {
  const figures = Object.entries(t.figures).map(([name, sql]) => `${sql} AS ${name}`);
  const hour = castInt(`(${t.at} + ?) / ${HOUR}`, x.dialecte);
  const rows: Row[] = [];
  for (const { from, to, offset } of o.period.stretches) {
    const { conditions, values } = rowsBetween(t, from, to, o.filter);
    const read = await x.all<Row>(
      `SELECT ${hour} AS hour, ${part} AS part, ${figures.join(", ")} FROM ${t.from} ` +
        `WHERE ${conditions.join(" AND ")}${t.raw ? "" : " GROUP BY 1, 2"}`,
      [offset, ...values],
    );
    for (const row of read) rows.push(row);
    await othersFirst();
  }
  return rows;
}

function bySlot(rows: readonly Row[], p: Period): Row[][] {
  const slots = Array.from({ length: p.count }, (): Row[] => []);
  for (const row of rows) slots[Math.floor((row.hour - p.firstHour) / p.hoursPerSlot)]?.push(row);
  return slots;
}

interface Reading {
  readonly rows: Row[];
  readonly slots: Row[][];
}

/** Each table is read once for all the measures that need it; `gauges`: those read of the samples. */
function reader(x: Executeur, o: MetricsRequest, split?: MetricsDimension) {
  const tables: Record<TableName, Table> = tablesOf(x.dialecte);
  const gauges = new Set(o.measures.flatMap((id) => MEASURES[id].gauge ?? []));
  const samples = Object.entries(tables.samples.figures).filter(([name]) => gauges.has(name));
  tables.samples = { ...tables.samples, figures: Object.fromEntries(samples) };
  const known = new Map<TableName, Promise<Reading>>();
  const read = async (t: Table, part: string): Promise<Reading> => {
    const rows = await readRows(x, t, part, o);
    return { rows, slots: bySlot(rows, o.period) };
  };
  /** `null`: the filter or the split does not apply to the measure. */
  return async (m: Measure): Promise<Reading | null> => {
    const t = tables[m.table];
    const part = split === undefined ? (t.part ?? "''") : t.dimensions[split];
    if (part === undefined || (split && m.distinct) || filtersOf(o.filter).some(([by]) => !filterOn(t, by)))
      return null;
    const reading = known.get(m.table) ?? read(t, part);
    known.set(m.table, reading);
    return reading;
  };
}

const partOf = (row: Row): string => storedLabel(row.part, "");
const serverOf = (rows: readonly Row[]): string =>
  rows.map((row) => storedLabel(row["server"], "")).find((name) => name !== "") ?? "";

/** The measures of a period; `last`: the hour its totals stop in, as far as they count it. */
export async function metricsSeries(
  x: Executeur,
  o: MetricsRequest & { readonly last?: Period | undefined },
): Promise<Series> {
  const { last } = o;
  const readingOf = reader(x, o);
  const lastOf = last && reader(x, { ...o, period: last });
  const seriesOf = (m: Measure, { rows, slots }: Reading, end: readonly Row[]) => {
    const values = slots.map(m.value);
    const counted = last ? [...rows.filter(({ hour }) => hour < last.firstHour), ...end] : rows;
    const levels = last ? bySlot(counted, o.period).map(m.value) : values;
    return {
      total: m.level ? (levels.findLast((v) => v !== null) ?? null) : m.value(counted),
      slots: values,
    };
  };
  const measured = o.measures.map(async (id): Promise<[string, Series[MetricsMeasure]]> => {
    const m = MEASURES[id];
    const reading = await readingOf(m);
    if (reading === null) return [id, null];
    const end = (await lastOf?.(m))?.rows ?? [];
    if (!m.parts) return [id, seriesOf(m, reading, end)];
    const parts = [...Map.groupBy(reading.rows, partOf)].filter(([part]) => part !== "");
    const own = parts.map(([part, rows]) => [
      part,
      seriesOf(
        m,
        { rows, slots: bySlot(rows, o.period) },
        end.filter((row) => partOf(row) === part),
      ),
    ]);
    return [id, { ...seriesOf(m, reading, end), parts: Object.fromEntries(own) }];
  });
  return Object.fromEntries(await Promise.all(measured));
}

/** Names of accounts by id; an account deleted since has none. */
export async function usernames(x: Executeur, ids: readonly number[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const marks = ids.map(() => "?").join(", ");
  const rows = await x.valeurs(`SELECT id, username FROM users WHERE id IN (${marks})`, ids);
  return new Map(rows.map(([id, name]) => [storedLabel(id, ""), storedLabel(name, "")]));
}

/** The measures by account, origin, model or tool: the `limit` first rows by the first measure, among `keys` when given, then the others together; `slots`: each one slot by slot too. */
export async function metricsSplit(
  x: Executeur,
  o: MetricsRequest & {
    readonly split: MetricsDimension;
    readonly limit: number;
    readonly keys?: readonly string[] | undefined;
    readonly slots?: boolean;
  },
): Promise<Split> {
  const readingOf = reader(x, o, o.split);
  const main = MEASURES[o.measures[0] ?? "tokens"];
  const read = await Promise.all(
    o.measures.map(async (id) => {
      const rows = (await readingOf(MEASURES[id]))?.rows;
      return { id, value: MEASURES[id].value, parts: rows && Map.groupBy(rows, partOf) };
    }),
  );
  const keys = new Set(read.flatMap(({ parts }) => [...(parts?.keys() ?? [])]));
  const [first] = read;
  const ranked = [...keys]
    .map((key) => ({ key, weight: main.value(first?.parts?.get(key) ?? []) ?? 0 }))
    .sort((a, b) => b.weight - a.weight || (a.key < b.key ? -1 : 1));
  const order = ranked.filter(({ key }) => o.keys?.includes(key) ?? true).slice(0, o.limit);
  const left = ranked.filter((row) => !order.includes(row));
  /** The figures of some keys together. */
  const figuresOf = (own: readonly string[]) => {
    const of = read.map(({ id, value, parts }) => ({
      id,
      value,
      rows: parts && own.flatMap((key) => parts.get(key) ?? []),
    }));
    return {
      values: Object.fromEntries(of.map(({ id, value, rows }) => [id, rows ? value(rows) : null])),
      ...(o.slots && {
        slots: Object.fromEntries(
          of.flatMap(({ id, value, rows }) => (rows ? [[id, bySlot(rows, o.period).map(value)]] : [])),
        ),
      }),
    };
  };
  const accounts = o.split === "user" ? order.flatMap(({ key }) => (key ? [Number(key)] : [])) : [];
  const names = await usernames(x, accounts);
  return {
    rows: order.map(({ key }) => ({
      key,
      label: names.get(key) ?? (o.split === "user" ? "" : key),
      server: serverOf(first?.parts?.get(key) ?? []),
      ...figuresOf([key]),
    })),
    others: left.length ? { count: left.length, ...figuresOf(left.map(({ key }) => key)) } : null,
  };
}

/** Runs drawn at most: enough to see the shape. */
const RUNS_DRAWN = 900;

/** How long the model takes: runs that ended well by what they read, evenly drawn, and replies by stretch of duration. */
export async function metricsDurations(
  x: Executeur,
  { period, filter }: FigureScope,
): Promise<z.infer<typeof metricsDurationsSchema>> {
  const { runs, durations } = tablesOf(x.dialecte);
  const of = rowsBetween(runs, period.start, period.end, filter);
  const where = [...of.conditions, RUN_TIMED, "status = 'ok'", "input_tokens > 0"].join(" AND ");
  const counted = await x.valeurs(`SELECT COUNT(*) FROM runs WHERE ${where}`, of.values);
  const every = Math.max(1, Math.ceil(storedCount(counted[0]?.[0]) / RUNS_DRAWN));
  const drawn = await x.all<Record<string, unknown>>(
    "SELECT id, user_id, kind, model, input_tokens, tool_calls, ended_at - started_at AS seconds FROM " +
      `(SELECT runs.*, ROW_NUMBER() OVER (ORDER BY started_at, id) AS place FROM runs WHERE ${where}) AS drawn ` +
      "WHERE place % ? = 0",
    [...of.values, every],
  );
  const names = await usernames(x, [
    ...new Set(drawn.flatMap((run) => storedFigure(run["user_id"], "account") ?? [])),
  ]);
  const applies = filtersOf(filter).every(([by]) => filterOn(durations, by));
  const timed = rowsBetween(durations, period.start, period.end, filter);
  const ends = DURATION_BOUNDS.map((bound) => when(`duration_ms < ${bound * 1000}`));
  const [under = []] = applies
    ? await x.valeurs(
        `SELECT ${[...ends, "COUNT(*)"].join(", ")} FROM usage_events WHERE ${timed.conditions.join(" AND ")}`,
        timed.values,
      )
    : [];
  const totals = [...ends, ""].map((_, i) => storedCount(under[i] ?? 0));
  return {
    every,
    runs: drawn.map((run) => ({
      id: storedLabel(run["id"], ""),
      username: names.get(storedLabel(run["user_id"], "")) ?? "",
      kind: storedLabel(run["kind"], ""),
      model: storedLabel(run["model"], ""),
      input_tokens: storedCount(run["input_tokens"]),
      seconds: storedFigure(run["seconds"], "duration of a run") ?? 0,
      tool_calls: storedCount(run["tool_calls"]),
    })),
    durations: applies ? totals.map((n, i) => n - (totals[i - 1] ?? 0)) : [],
  };
}

/** First moment the replies and the samples of the machine were kept from. */
export async function measuredSince(x: Executeur): Promise<number | null> {
  const firsts = await Promise.all([
    x.valeurs("SELECT MIN(ts) FROM usage_events"),
    x.valeurs("SELECT MIN(created_at) FROM metric_events WHERE event_type = 'proc_sample'"),
  ]);
  const known = firsts.flatMap(([row]) => storedFigure(row?.[0], "first moment measured") ?? []);
  return known.length ? Math.min(...known) : null;
}
