// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/measures.ts — console › Metrics: the measures of each section in their order, how each one is written and drawn, the breakdowns beside them. */
import type {
  MetricsDimension,
  MetricsMeasure,
  MetricsSeries,
  ReplyFailureCause,
  ToolFailureCause,
} from "@elpis/contracts";

import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { daysText, decimal, gigabytes, glued, megabytes, percent, seconds, tokens, whole } from "./figures";
import type { Figure } from "./figures";

/** `of`: another measure at the same place, for a share; `o`: what the server said with the figures. */
export type Format = (v: number, of: (id: MetricsMeasure) => number | null, o: MetricsSeries) => Figure;

export interface Measure {
  readonly id: MetricsMeasure;
  readonly text: TextKey;
  readonly help?: TextKey | ((o: MetricsSeries) => string);
  readonly format: Format;
  /** The same without what surrounds it, for an axis or a point. */
  readonly plain?: (v: number) => Figure;
  /** What it can be split by, when it is less than its section. */
  readonly dimensions?: readonly MetricsDimension[];
  /** A level is a line; what is counted is bars. */
  readonly level?: true;
  /** Highest values, the area drawn behind the line. */
  readonly top?: MetricsMeasure;
  /** Top of the curve, that of the values by default. */
  readonly max?: (o: MetricsSeries) => number;
  /** Counts failures; `of`: among those, enough of which raises the alarm. */
  readonly failure?: true;
  readonly of?: MetricsMeasure;
  /** Name of its parts, one row each. */
  readonly part?: (key: string) => string;
  readonly rows?: readonly Measure[];
}

export interface Section {
  readonly id: string;
  readonly text: TextKey;
  /** What its figures can be kept to. */
  readonly dimensions: readonly MetricsDimension[];
  readonly rows: readonly Measure[];
}

const withUnit = ([value, unit]: Figure, more: string, between = " "): Figure => [
  value,
  [unit, more].filter(Boolean).join(between),
];
const shareOf = (v: number, all: number | null): string => glued(percent(all ? (100 * v) / all : 0));
/** A count of failures and their share of `id`. */
const failures =
  (id: MetricsMeasure): Format =>
  (v, of) => [whole(v)[0], v ? shareOf(v, of(id)) : ""];
/** An amount of memory or of disk against the whole. */
const outOf = (v: number, mb: number): Figure =>
  withUnit(gigabytes(v), t("admin:metrics.of", { all: gigabytes(mb)[0] }));

const REPLY_CAUSES: Readonly<Record<ReplyFailureCause, TextKey>> = {
  context_overflow: "admin:causes.context_overflow",
  invalid_request: "admin:causes.invalid_request",
  forbidden: "admin:causes.forbidden",
  rate_limited: "admin:causes.rate_limited",
  refused: "admin:causes.refused",
  loading: "admin:causes.loading",
  unreachable: "admin:causes.unreachable",
  timeout: "admin:causes.timeout",
  interrupted: "admin:causes.interrupted",
  unknown: "admin:causes.unknown",
};
export const TOOL_CAUSES: Readonly<Record<ToolFailureCause, TextKey>> = {
  invalid: "admin:causes.invalid",
  rule: "admin:causes.rule",
  unavailable: "admin:causes.unavailable",
  timeout: "admin:causes.timeout",
  internal: "admin:causes.internal",
  unknown: "admin:causes.unknown",
};
/** Name of a cause, "unknown" for one this version does not know. */
const named =
  (causes: Readonly<Record<string, TextKey>>) =>
  (cause: string): string =>
    t(causes[cause] ?? "admin:causes.unknown");
export const replyCause = named(REPLY_CAUSES);
export const toolCause = named(TOOL_CAUSES);

const FULL = (): number => 100;
const count = (id: MetricsMeasure, text: TextKey, more: Partial<Measure> = {}): Measure => ({
  id,
  text,
  format: whole,
  ...more,
});

const BY_USER = ["user"] as const;

export const SECTIONS = {
  usage: {
    id: "usage",
    text: "admin:metrics.usage",
    dimensions: ["user", "origin", "model"],
    rows: [
      count("users", "admin:metrics.users", {
        help: "admin:metrics.users_help",
        format: (v, _of, o) => [whole(v)[0], t("admin:metrics.of", { all: whole(o.accounts)[0] })],
        plain: whole,
        dimensions: [],
        rows: [count("logins", "admin:metrics.logins", { dimensions: BY_USER })],
      }),
      count("chats", "admin:metrics.chats", {
        help: "admin:metrics.chats_help",
        dimensions: BY_USER,
        rows: [
          count("chats_active", "admin:metrics.chats_active", {
            help: "admin:metrics.chats_active_help",
            dimensions: [],
            level: true,
          }),
          count("chats_archived", "admin:metrics.chats_archived", { dimensions: BY_USER }),
        ],
      }),
      count("messages", "admin:metrics.messages", {
        help: "admin:metrics.messages_help",
        rows: [
          count("messages_per_chat", "admin:metrics.messages_per_chat", {
            format: decimal,
            level: true,
            dimensions: [],
          }),
          count("messages_kept", "admin:metrics.messages_kept", {
            help: "admin:metrics.messages_kept_help",
            dimensions: [],
            level: true,
          }),
        ],
      }),
      count("tokens", "admin:metrics.tokens", {
        format: tokens,
        rows: [
          count("cache_read", "admin:metrics.cache_read", {
            help: "admin:metrics.cache_read_help",
            format: tokens,
          }),
          count("cache_written", "admin:metrics.cache_written", {
            help: "admin:metrics.cache_written_help",
            format: tokens,
          }),
          count("uncached", "admin:metrics.uncached", {
            help: "admin:metrics.uncached_help",
            format: tokens,
          }),
          count("thinking", "admin:metrics.thinking", {
            help: "admin:metrics.thinking_help",
            format: tokens,
          }),
          count("answer", "admin:metrics.answer", { help: "admin:metrics.answer_help", format: tokens }),
        ],
      }),
      count("off_hours", "admin:metrics.off_hours", {
        help: ({ business: { start, end, days } }) =>
          t("admin:metrics.off_hours_help", { start, end, days: daysText(days) }),
        format: (v, of) => withUnit(tokens(v), v ? shareOf(v, of("tokens")) : "", " · "),
        plain: tokens,
      }),
      count("routines", "admin:metrics.routines", {
        dimensions: BY_USER,
        rows: [
          count("routines_ok", "admin:metrics.routines_ok", { dimensions: BY_USER }),
          count("routines_failed", "admin:metrics.routines_failed", { failure: true, dimensions: BY_USER }),
          count("routines_missed", "admin:metrics.routines_missed", {
            help: "admin:metrics.routines_missed_help",
            dimensions: BY_USER,
            failure: true,
          }),
          count("minutes_skipped", "admin:metrics.minutes_skipped", {
            help: "admin:metrics.minutes_skipped_help",
            dimensions: [],
            failure: true,
          }),
        ],
      }),
    ],
  },
  engines: {
    id: "engines",
    text: "admin:metrics.engines",
    dimensions: ["user", "origin", "model"],
    rows: [
      count("replies", "admin:metrics.replies", {
        help: "admin:metrics.replies_help",
        rows: [
          count("replies_ok", "admin:metrics.replies_ok"),
          count("replies_stopped", "admin:metrics.replies_stopped", {
            help: "admin:metrics.replies_stopped_help",
          }),
          count("replies_limited", "admin:metrics.replies_limited", {
            help: "admin:metrics.replies_limited_help",
          }),
        ],
      }),
      count("speed", "admin:metrics.speed", {
        help: "admin:metrics.speed_help",
        format: (v) => [whole(v)[0], t("admin:metrics.tokens_per_second")],
        level: true,
      }),
      count("duration_p95", "admin:metrics.duration_p95", {
        help: "admin:metrics.duration_p95_help",
        format: seconds,
        level: true,
        rows: [
          count("duration_avg", "admin:metrics.average", { format: seconds, level: true }),
          count("duration_p50", "admin:metrics.duration_p50", {
            help: "admin:metrics.duration_p50_help",
            format: seconds,
            level: true,
          }),
          count("duration_p75", "admin:metrics.duration_p75", {
            help: "admin:metrics.duration_p75_help",
            format: seconds,
            level: true,
          }),
          count("duration_p99", "admin:metrics.duration_p99", {
            help: "admin:metrics.duration_p99_help",
            format: seconds,
            level: true,
          }),
          count("model_loads", "admin:metrics.model_loads", {
            help: "admin:metrics.model_loads_help",
            dimensions: ["user", "model"],
          }),
        ],
      }),
      count("replies_failed", "admin:metrics.failures", {
        help: "admin:metrics.replies_failed_help",
        format: failures("replies"),
        plain: whole,
        failure: true,
        of: "replies",
        part: replyCause,
      }),
      count("cache_share", "admin:metrics.cache_share", {
        help: "admin:metrics.cache_share_help",
        format: percent,
        level: true,
        max: FULL,
        rows: [
          count("cache_served", "admin:metrics.cache_served", {
            help: "admin:metrics.cache_served_help",
            format: percent,
            level: true,
            max: FULL,
          }),
        ],
      }),
    ],
  },
  tools: {
    id: "tools",
    text: "admin:metrics.tools",
    dimensions: ["user", "origin", "model", "tool"],
    rows: [
      count("calls", "admin:metrics.calls", {
        rows: [
          count("calls_ok", "admin:metrics.calls_ok"),
          count("commands_failed", "admin:metrics.commands_failed", {
            help: "admin:metrics.commands_failed_help",
          }),
        ],
      }),
      count("calls_failed", "admin:metrics.failures", {
        help: "admin:metrics.calls_failed_help",
        format: failures("calls"),
        plain: whole,
        failure: true,
        of: "calls",
        part: toolCause,
      }),
      count("call_duration", "admin:metrics.call_duration", { format: seconds, level: true }),
      count("files", "admin:metrics.files", {
        dimensions: BY_USER,
        part: (extension) => (extension ? `.${extension}` : t("admin:metrics.no_extension")),
        rows: [
          count("write_duration", "admin:metrics.write_duration", {
            help: "admin:metrics.write_duration_help",
            dimensions: BY_USER,
            format: seconds,
            level: true,
          }),
        ],
      }),
    ],
  },
  server: {
    id: "server",
    text: "admin:metrics.server",
    dimensions: [],
    rows: [
      count("cpu", "admin:metrics.cpu", {
        help: "admin:metrics.cpu_help",
        format: (v, of) => {
          const top = of("cpu_max");
          const unit = top === null ? "%" : t("admin:metrics.cpu_unit", { max: whole(top)[0] });
          return [whole(v)[0], unit];
        },
        level: true,
        plain: percent,
        top: "cpu_max",
        max: FULL,
      }),
      count("memory", "admin:metrics.memory", {
        format: (v, _of, o) => outOf(v, o.memory_mb),
        plain: gigabytes,
        level: true,
        max: (o) => o.memory_mb,
        rows: [
          count("containers_memory", "admin:metrics.containers_memory", {
            help: "admin:metrics.containers_memory_help",
            format: megabytes,
            level: true,
          }),
          count("containers", "admin:containers.running", {
            help: "admin:metrics.containers_help",
            level: true,
          }),
        ],
      }),
      count("disk", "admin:metrics.disk", {
        format: (v, _of, o) => outOf(v, o.disk_mb),
        plain: gigabytes,
        level: true,
        max: (o) => o.disk_mb,
      }),
      count("database", "admin:metrics.database", { format: megabytes, level: true }),
      count("app_memory", "admin:metrics.app_memory", {
        help: "admin:metrics.app_memory_help",
        format: megabytes,
        level: true,
        rows: [
          count("app_replies", "admin:metrics.app_replies", { level: true }),
          count("app_routines", "admin:metrics.app_routines", { level: true }),
          count("app_files", "admin:metrics.app_files", { level: true }),
          count("app_threads", "admin:metrics.app_threads", { level: true }),
          count("app_tabs", "admin:metrics.app_tabs", { level: true }),
          count("app_terminals", "admin:metrics.app_terminals", { level: true }),
          count("app_tasks", "admin:metrics.app_tasks", { level: true }),
          count("app_wal", "admin:metrics.app_wal", { format: megabytes, level: true }),
        ],
      }),
    ],
  },
} as const satisfies Record<string, Section>;

const RUNS_FAILED = count("runs_failed", "admin:metrics.failures", {
  help: "admin:metrics.runs_failed_help",
  format: failures("runs"),
  failure: true,
  of: "runs",
});
/** What stands above the list of runs. */
export const RUN_ROWS: readonly Measure[] = [count("runs", "admin:metrics.runs"), RUNS_FAILED];

const ROWS = Object.values(SECTIONS).flatMap(({ rows }): readonly Measure[] => rows);
/** Rows of Metrics, as they are there. */
const same = (...ids: readonly MetricsMeasure[]): Measure[] =>
  ids.flatMap((id) => ROWS.filter((m) => m.id === id));
const RUN_DURATION = count("run_duration", "admin:day.duration", { format: seconds, level: true });
/** The day of a service, on its own page. */
export const DAY_ROWS: Readonly<Record<string, readonly Measure[]>> = {
  inference: same("replies", "speed", "duration_p95", "replies_failed"),
  compression: [
    count("runs", "admin:day.summaries"),
    count("context_freed", "admin:day.context_freed", {
      help: "admin:day.context_freed_help",
      format: percent,
      level: true,
      max: FULL,
    }),
  ],
  images: [count("runs", "admin:nav.pages.images.label"), RUN_DURATION, RUNS_FAILED],
  mcp: same("calls", "calls_failed", "call_duration"),
  "sandbox-agents": [
    count("runs", "admin:day.launches"),
    RUN_DURATION,
    RUNS_FAILED,
    count("runs_stopped", "admin:day.stopped"),
  ],
  routines: RUN_ROWS,
  "sandbox-containers": [
    count("containers", "admin:containers.running", { level: true }),
    count("containers_memory", "admin:containers.memory", { format: megabytes, level: true }),
    ...same("disk").map((disk) => ({ ...disk, help: "admin:day.disk_help" as const })),
  ],
};

/** A measure among all those there are, and what it can be split by. */
export interface Choice {
  readonly measure: Measure;
  readonly section: TextKey;
  /** Name of the one it details, before its own. */
  readonly under?: TextKey;
  readonly dimensions: readonly MetricsDimension[];
}
export const CHOICES: readonly Choice[] = Object.values(SECTIONS).flatMap(
  ({ text: section, dimensions, rows }: Section) =>
    rows.flatMap((measure) => [
      { measure, section, dimensions: measure.dimensions ?? dimensions },
      ...(measure.rows ?? []).map((detail) => ({
        measure: detail,
        section,
        under: measure.text,
        dimensions: detail.dimensions ?? dimensions,
      })),
    ]),
);
const BY_ID = new Map(CHOICES.map((choice) => [choice.measure.id, choice]));
export function choiceOf(id: MetricsMeasure): Choice {
  const choice = BY_ID.get(id);
  if (!choice) throw new Error(`no measure ${id} to choose`);
  return choice;
}
/** Its value alone, as an axis or a point says it. */
export const plainly =
  ({ plain, format }: Measure) =>
  (v: number): string =>
    glued(plain ? plain(v) : format(v, () => null, {} as MetricsSeries));

/** What it means, in more words. */
export const helpOf = ({ help }: Measure, o?: MetricsSeries): string | undefined =>
  typeof help === "function" ? o && help(o) : help && t(help);

/** Share of failures from which a figure is to watch, then in trouble. */
const WATCHED = 5;
const TROUBLE = 20;
export function failureState(failed: number | null, all: number | null): "" | "warn" | "down" {
  const share = failed && all ? (100 * failed) / all : 0;
  return share >= TROUBLE ? "down" : share >= WATCHED ? "warn" : "";
}
