// SPDX-License-Identifier: MIT
/** apps/core/src/routines/rows-schema.ts — what a row of `editor_routines` or `editor_routine_runs` may hold on either engine (numbers, 1/0 flags, null columns, JSON text) and the typed row each reader returns: an unreadable column takes its default (its restrictive value on a flag), an unreadable wholeNumber makes the row unreadable. */
import { bestEffort, estDict, parseStoredJson, safeSlice, warnThrottled } from "@elpis/common";
import type { Dict } from "@elpis/common";
import type { Ligne } from "@elpis/db";
import { z } from "zod";

export const NOTIFY_ON_VALUES: readonly string[] = ["all", "error", "none"];
export const KEEP_MAX = 500;
const RUN_FILES_MAX = 40;
const RUN_FILE_PATH_MAX = 400;

/** A row whose wholeNumber (or a column that decides how it runs) cannot be read; names the table and the column, never the content. */
class StoredRowUnreadable extends Error {
  readonly table: string;
  readonly column: string;

  constructor(table: string, column: string) {
    super(`[routines] ${table}.${column} cannot be read`);
    this.name = "StoredRowUnreadable";
    this.table = table;
    this.column = column;
  }
}

/** Ids of skills: non-empty trimmed texts, without duplicates, in order. */
export function sanitizeSkills(value: unknown): string[] {
  const out: string[] = [];
  if (!Array.isArray(value)) return out;
  for (const raw of value) {
    if (typeof raw !== "string") continue;
    const s = raw.trim();
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}

/** Paths a run produced: non-empty trimmed texts, cut, without duplicates, bounded, in writing order. */
export function sanitizeRunFiles(value: unknown): string[] {
  const out: string[] = [];
  if (!Array.isArray(value)) return out;
  for (const raw of value) {
    if (typeof raw !== "string") continue;
    const p = safeSlice(raw.trim(), 0, RUN_FILE_PATH_MAX);
    if (p && !out.includes(p)) out.push(p);
    if (out.length >= RUN_FILES_MAX) break;
  }
  return out;
}

/** A usage figure written to a run: a whole number of at least 0; a value that is not a finite number is 0, so closing a run never fails on it. */
export function wholeCount(v: unknown): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return 0;
  return Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.trunc(v)));
}

/** The "kept" counters bounded to [0, KEEP_MAX]: a count is kept as a whole number, anything else is 0. */
export function normKeep(value: unknown): number {
  if (typeof value === "bigint") return value > 0n ? KEEP_MAX : 0;
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(KEEP_MAX, Math.trunc(value)));
}

/** `all` (also for an unknown value), `error` or `none`, trimmed and in lower case. */
export function normNotifyOn(value: unknown): string {
  const v = typeof value === "string" ? value.trim().toLowerCase() : "";
  return NOTIFY_ON_VALUES.includes(v) ? v : "all";
}

/** `null` and blank text read as unset: the column takes its default, without a trace. */
const unsetWhenBlank = (v: unknown): unknown => (v === null || v === "" ? undefined : v);

const FLAG = z.union([z.boolean(), z.literal([0, 1]).transform((n) => n === 1)], {
  error: "expected a flag",
});
/** A flag that opens something: unreadable gives false. */
const flag = z.preprocess((v) => (v === null ? undefined : v), FLAG.default(false));

const wholeNumber = z.int({ error: "expected a whole number" });
const text = z.preprocess(
  (v) => (v === null ? undefined : v),
  z.string({ error: "expected text" }).default(""),
);
const textOrNull = z.preprocess(
  (v) => (v === undefined ? null : v),
  z.string({ error: "expected text" }).nullable(),
);
const instant = z.preprocess(
  (v) => (v === null ? undefined : v),
  z
    .number({ error: "expected a number" })
    .refine(Number.isFinite, { error: "expected a finite number" })
    .default(0),
);
const instantOrNull = z.preprocess(
  (v) => (v === undefined ? null : v),
  z
    .number({ error: "expected a number" })
    .refine(Number.isFinite, { error: "expected a finite number" })
    .nullable(),
);
const countOrNull = z.preprocess((v) => (v === undefined ? null : v), wholeNumber.nullable());
const keepCount = z.preprocess(
  (v) => (v === null ? undefined : v),
  z
    .union([z.number({ error: "expected a number" }), z.bigint()], { error: "expected a number" })
    .transform(normKeep)
    .default(0),
);

/** JSON text in plain values; text that is not JSON does not parse. */
const jsonText = z.string({ error: "expected JSON text" }).transform((source, ctx): unknown => {
  const read = bestEffort(
    "[routines] parse stored json",
    () => ({ value: parseStoredJson(source) }),
    (e) => e instanceof SyntaxError,
  );
  if (read === undefined) {
    ctx.addIssue({ code: "custom", message: "expected JSON" });
    return z.NEVER;
  }
  return read.value;
});

/** A JSON column in plain values; a blank column is unset, text that is not JSON does not parse. */
function jsonColumn<T extends z.ZodType>(shape: T, fallback: () => z.output<T>) {
  return z
    .preprocess(unsetWhenBlank, jsonText.pipe(shape).optional())
    .transform((value): z.output<T> => value ?? fallback());
}

const TRIGGER_AFTER_ON = z.enum(["ok", "error", "always"], { error: "expected ok, error or always" });

const routineColumns = z.object({
  id: wholeNumber,
  owner_user_id: wholeNumber,
  name: text,
  cron_expr: text,
  model: textOrNull,
  system_prompt: text,
  task_prompt: text,
  mcp_snapshot: jsonColumn(z.array(z.unknown()), () => []),
  skills: jsonColumn(
    z.array(z.unknown()).transform((a) => sanitizeSkills(a)),
    () => [],
  ),
  thinking_mode: flag,
  enabled: flag,
  created_at: instant,
  updated_at: instant,
  last_fire_minute: textOrNull,
  runs_keep: keepCount,
  notify_on: z.preprocess(
    (v) => (v === null ? undefined : v),
    z.string({ error: "expected text" }).transform(normNotifyOn).default("all"),
  ),
  notify_keep: keepCount,
  webhook_enabled: flag,
  webhook_secret_enc: textOrNull,
  trigger_after_id: z.preprocess(
    (v) => (v === null || v === 0 ? undefined : v),
    wholeNumber.nullable().default(null),
  ),
  trigger_after_on: z.preprocess(unsetWhenBlank, TRIGGER_AFTER_ON.default("ok")),
  connector_id: z.preprocess(
    (v) => (v === null || v === 0 ? undefined : v),
    wholeNumber.nullable().default(null),
  ),
});

/** A routine as the store serves it (and the API answers): JSON decoded, flags as booleans, the secret never present. */
export interface Routine {
  id: number;
  owner_user_id: number;
  name: string;
  cron_expr: string;
  model: string | null;
  system_prompt: string;
  task_prompt: string;
  mcp_snapshot: unknown[];
  skills: string[];
  thinking_mode: boolean;
  enabled: boolean;
  created_at: number;
  updated_at: number;
  last_fire_minute: string | null;
  runs_keep: number;
  notify_on: string;
  notify_keep: number;
  webhook_enabled: boolean;
  /** `null` when the stored filter cannot be read: it lets no delivery through. */
  webhook_filter: Dict | null;
  trigger_after_id: number | null;
  trigger_after_on: "ok" | "error" | "always";
  agents_enabled: false;
  connector_id: number | null;
  webhook_has_secret: boolean;
}

const runColumns = z.object({
  id: wholeNumber,
  routine_id: wholeNumber,
  owner_user_id: wholeNumber,
  status: text,
  trigger: text,
  started_at: instant,
  ended_at: instantOrNull,
  duration_ms: countOrNull,
  input_tokens: countOrNull,
  output_tokens: countOrNull,
  summary: textOrNull,
  error: textOrNull,
  tool_limit_reached: z.preprocess((v) => (v === null ? undefined : v), wholeNumber.default(0)),
  worker_boot_id: textOrNull,
  heartbeat_at: instantOrNull,
  files: jsonColumn(
    z.array(z.unknown()).transform((a) => sanitizeRunFiles(a)),
    () => [],
  ),
});

/** A run row as the store serves it: instants as seconds, `files` as the list of paths. */
export type RoutineRun = z.output<typeof runColumns>;

const lastRunColumns = z.object({
  routine_id: wholeNumber,
  status: text,
  started_at: instant,
  ended_at: instantOrNull,
  duration_ms: countOrNull,
});

/** The state of the latest run of a routine, as the routine list shows it. */
export type LastRun = z.output<typeof lastRunColumns>;

const countColumns = z.object({ n: wholeNumber });
const runningColumns = z.object({ routine_id: wholeNumber, n: wholeNumber });
const keepColumns = z.object({ rid: wholeNumber, keep: keepCount });

/** Columns whose unreadable form makes the row unreadable: they are an wholeNumber, or decide which engine runs it. */
const IDENTITY = new Set(["id", "owner_user_id", "routine_id", "rid", "connector_id", "n"]);

/** Parses the columns of `row`; one that does not parse takes its default (flags: false) and is reported once a minute with its reason, never its value; an wholeNumber that does not parse throws. */
function parseColumns<S extends z.ZodObject>(schema: S, table: string, row: Ligne): z.output<S> {
  const input: Record<string, unknown> = { ...row };
  const first = schema.safeParse(input);
  if (first.success) return first.data;
  for (const issue of first.error.issues) {
    const column = issue.path[0];
    if (typeof column !== "string") continue;
    if (IDENTITY.has(column)) throw new StoredRowUnreadable(table, column);
    warnThrottled(`[routines] ${table}.${column} unreadable (${issue.message})`, "default used");
    input[column] = null;
  }
  const second = schema.safeParse(input);
  if (second.success) return second.data;
  throw new StoredRowUnreadable(table, String(second.error.issues[0]?.path[0] ?? ""));
}

const filterObject = jsonText.pipe(z.custom<Dict>((v) => estDict(v), { error: "expected an object" }));

/** The stored filter: a blank or absent column is no filter (`{}`), a column that is not a JSON object is unreadable (`null`). */
function readFilterColumn(raw: unknown): Dict | null {
  if (raw === undefined || raw === null || raw === "") return {};
  const read = filterObject.safeParse(raw);
  if (read.success) return read.data;
  warnThrottled("[routines] editor_routines.webhook_filter unreadable", "nothing is let through");
  return null;
}

/** One `editor_routines` row; an unreadable wholeNumber or connector throws. The legacy plaintext secret and mode columns are not read. */
export function readRoutine(row: Ligne): Routine {
  const c = parseColumns(routineColumns, "editor_routines", row);
  return {
    id: c.id,
    owner_user_id: c.owner_user_id,
    name: c.name,
    cron_expr: c.cron_expr,
    model: c.model,
    system_prompt: c.system_prompt,
    task_prompt: c.task_prompt,
    mcp_snapshot: c.mcp_snapshot,
    skills: c.skills,
    thinking_mode: c.thinking_mode,
    enabled: c.enabled,
    created_at: c.created_at,
    updated_at: c.updated_at,
    last_fire_minute: c.last_fire_minute,
    runs_keep: c.runs_keep,
    notify_on: c.notify_on,
    notify_keep: c.notify_keep,
    webhook_enabled: c.webhook_enabled,
    webhook_filter: readFilterColumn(row["webhook_filter"]),
    trigger_after_id: c.trigger_after_id,
    trigger_after_on: c.trigger_after_on,
    agents_enabled: false,
    connector_id: c.connector_id,
    webhook_has_secret: c.webhook_secret_enc !== null && c.webhook_secret_enc !== "",
  };
}

export function readRun(row: Ligne): RoutineRun {
  return parseColumns(runColumns, "editor_routine_runs", row);
}

export function readLastRun(row: Ligne): LastRun {
  return parseColumns(lastRunColumns, "editor_routine_runs", row);
}

/** The `n` of a `COUNT(*)` row; a row without a whole count throws. */
export function readCount(row: Ligne | undefined): number {
  return row === undefined ? 0 : parseColumns(countColumns, "editor_routine_runs", row).n;
}

/** What a stored webhook filter lets through. A form that cannot be read never lets a delivery through. */
interface WebhookFilter {
  /** Lower-cased names of the events listed. */
  events: string[];
  /** The filter lists events (an unreadable entry counts as listed): a delivery whose event is not in `events` is refused. */
  eventsDeclared: boolean;
  /** Branch to match, "" for none, `undefined` when the stored form cannot be read. */
  branch: string | undefined;
  /** Repository to match in lower case, "" for none, `undefined` when the stored form cannot be read. */
  repo: string | undefined;
}

const filterText = z.preprocess(
  (v) => (v === undefined || v === null ? "" : v),
  z.string({ error: "expected text" }).transform((t) => t.trim()),
);

/** The `webhook_filter` of a routine, key by key; a key of another form is reported once a minute (never its value). */
export function readWebhookFilter(filter: Dict | null): WebhookFilter {
  if (filter === null) return { events: [], eventsDeclared: true, branch: undefined, repo: undefined };
  const own = (key: string): unknown => (Object.hasOwn(filter, key) ? filter[key] : undefined);
  const unreadable = (key: string): void =>
    warnThrottled(`[routines] editor_routines.webhook_filter.${key} unreadable`, "nothing is let through");
  const listed = own("events");
  const events: string[] = [];
  let eventsDeclared = false;
  if (listed !== undefined && listed !== null) {
    if (!Array.isArray(listed)) {
      unreadable("events");
      eventsDeclared = true;
    } else
      for (const item of listed) {
        if (typeof item !== "string") {
          unreadable("events");
          eventsDeclared = true;
        } else if (item.trim() !== "") {
          events.push(item.trim().toLowerCase());
          eventsDeclared = true;
        }
      }
  }
  const branch = filterText.safeParse(own("branch"));
  const repo = filterText.safeParse(own("repo"));
  if (!branch.success) unreadable("branch");
  if (!repo.success) unreadable("repo");
  return {
    events,
    eventsDeclared,
    branch: branch.success ? branch.data : undefined,
    repo: repo.success ? repo.data.toLowerCase() : undefined,
  };
}

/** The run count of one routine in a `GROUP BY routine_id` row. */
export function readRunningCount(row: Ligne): { routine_id: number; n: number } {
  return parseColumns(runningColumns, "editor_routine_runs", row);
}

/** The routine id and `runs_keep` of the routine a run belongs to. */
export function readKeepRow(row: Ligne): { rid: number; keep: number } {
  return parseColumns(keepColumns, "editor_routines", row);
}

/** The rows that read, in order; one that cannot is skipped and reported once a minute (table and column, never the content), so a list never fails as a whole. */
export function readEach<T>(rows: readonly Ligne[], read: (row: Ligne) => T): T[] {
  const out: T[] = [];
  for (const row of rows) {
    try {
      out.push(read(row));
    } catch (e) {
      if (!(e instanceof StoredRowUnreadable)) throw e;
      warnThrottled(`[routines] ${e.table}.${e.column} cannot be read`, "row skipped");
    }
  }
  return out;
}
