// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/metrics-views.ts — console › Metrics: what each view reads of the server, and the charts it makes of it. */
import { DURATION_BOUNDS } from "@elpis/contracts";
import type {
  FolderSize,
  MetricsDimension,
  MetricsDurations,
  MetricsLive,
  MetricsMeasure,
  MetricsSeries,
  MetricsSplit,
} from "@elpis/contracts";

import { formatNumber } from "../../platform/format";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import type { Span } from "./activity";
import { counted, hueOf, writeSeconds, writeTokens } from "./charts";
import type { Chart, ChartAxis, Hue, Line, RankChart, TimeChart, Write } from "./charts";
import {
  glued,
  highest,
  LIVE_POINTS,
  megabytes,
  NO_FIGURE,
  percent,
  seconds,
  slotNames,
  weekday,
} from "./figures";
import type { Slots } from "./figures";
import { FOLDERS, sizeText } from "./folders";
import { dimensionName, hourRows } from "./measure-rows";
import { choiceOf, plainly, replyCause, toolCause } from "./measures";
import type { Choice } from "./measures";
import type { Ranks } from "./ranks";

export type ViewId = "overview" | "usage" | "models" | "tools" | "server" | "explore";
/** What the bars are cut by: a kind of tokens, or whom and what they come from. */
export type By = "" | "type" | MetricsDimension;

/** What is asked of the views where something can be chosen. */
export interface Asked {
  readonly span: Span;
  readonly view: ViewId;
  readonly figure: MetricsMeasure;
  readonly by: By;
  readonly line: boolean;
}
interface SplitAsk {
  readonly by: MetricsDimension;
  readonly measures: readonly MetricsMeasure[];
  /** Slot by slot, those with a colour apart and the others together. */
  readonly drawn?: true;
}
interface Needs {
  readonly measures: readonly MetricsMeasure[];
  readonly splits?: Readonly<Record<string, SplitAsk>>;
  /** Those also read over the period before. */
  readonly before?: readonly MetricsMeasure[];
  readonly hours?: boolean;
  readonly durations?: true;
}
/** What the server answered. */
export interface Answers {
  readonly asked: Asked;
  readonly series: MetricsSeries;
  readonly splits: Readonly<Record<string, MetricsSplit>>;
  readonly hours: MetricsSeries | null;
  readonly durations: MetricsDurations | null;
}
/** What the charts take besides: colours, the period before when it is shown, sizes of the folders. */
interface Around {
  readonly ranks: Ranks;
  readonly compared: boolean;
  readonly folders: readonly FolderSize[];
}

const TYPES = [
  "cache_read",
  "cache_written",
  "uncached",
  "thinking",
  "answer",
] as const satisfies readonly MetricsMeasure[];
const CAUSES_SHOWN = 5;
const YEAR = 365;
/** Days from which the way the disk fills says something. */
const TREND_DAYS = 7;

// ── Pieces ──────────────────────────────────────────────────────────────────
const nameOf = (id: MetricsMeasure): string => t(choiceOf(id).measure.text);
const totalOf = ({ measures }: MetricsSeries, id: MetricsMeasure): number | null =>
  measures[id]?.total ?? null;
const slotsOf = ({ measures }: MetricsSeries, id: MetricsMeasure): Slots => measures[id]?.slots ?? [];
const orNone = (v: number | null, write: Write): string => (v === null ? NO_FIGURE[0] : write(v));
const inPercent: Write = (v) => glued(percent(v));
const inGigabytes: Write = (v) =>
  glued([formatNumber(v, { maximumFractionDigits: 1 }), t("admin:metrics.gigabytes")]);
const inMegabytes: Write = (v) => glued(megabytes(v));
const scaled = (slots: Slots, by: number): Slots => slots.map((v) => (v === null ? null : v / by));

const time = (o: Omit<TimeChart, "kind">): TimeChart => ({ kind: "time", ...o });
/** Why a chart of measures has nothing to draw: the filters say nothing of them, or nothing happened. */
const nothingOf = ({ measures }: MetricsSeries, id: MetricsMeasure): { nothing?: string } =>
  measures[id] === null ? { nothing: t("admin:metrics.outside") } : {};

/** A measure as one line of a chart. */
const lineOf = (o: MetricsSeries, id: MetricsMeasure, hue: Hue, more: Partial<Line> = {}): Line => ({
  key: id,
  name: more.name ?? nameOf(id),
  hue,
  slots: slotsOf(o, id),
  ...more,
});
const tokenTypes = (o: MetricsSeries): Line[] =>
  TYPES.map((id, i) => lineOf(o, id, hueOf(i))).filter(({ slots }) => slots.some(Boolean));

/** A measure split over time: those with a colour, in their order, then the others together. */
function splitLines(
  split: MetricsSplit | undefined,
  by: MetricsDimension,
  id: MetricsMeasure,
  ranks: Ranks,
  as?: Line["as"],
): Line[] {
  if (!split) return [];
  const shape = as ? { as } : {};
  const own = split.rows
    .map(({ key, label, slots }) => ({
      key,
      name: dimensionName(by, key, label),
      hue: ranks.hue(by, key),
      slots: slots?.[id] ?? [],
      place: ranks.placeOf(by, key),
    }))
    .sort((a, b) => a.place - b.place)
    .map(({ key, name, hue, slots }): Line => ({ key: `${by}/${key}`, name, hue, slots, ...shape }));
  const { others } = split;
  const rest = others && {
    key: "others",
    name: t("admin:metrics.others", { n: others.count }),
    hue: "other" as const,
    slots: others.slots?.[id] ?? [],
    ...shape,
  };
  return [...own, ...(rest ? [rest] : [])].filter(({ slots }) =>
    slots.some(as ? (v) => v !== null : Boolean),
  );
}
/** Failures by cause, the most frequent first; the last colour gathers nothing: a cause has its own row in the table. */
function causes(
  o: MetricsSeries,
  id: "replies_failed" | "calls_failed",
  all: "replies" | "calls",
): TimeChart {
  const named = id === "replies_failed" ? replyCause : toolCause;
  const parts = Object.entries(o.measures[id]?.parts ?? {}).sort(
    ([, a], [, b]) => (b.total ?? 0) - (a.total ?? 0),
  );
  const failed = totalOf(o, id);
  const of = totalOf(o, all);
  const lines = parts.map(([key, { slots }], i): Line => ({
    key,
    name: named(key),
    hue: i < CAUSES_SHOWN ? hueOf(i) : "other",
    slots,
  }));
  return time({
    id: "causes",
    title: t("admin:metrics.by_cause"),
    figure: orNone(failed, counted),
    note:
      failed && of
        ? `${inPercent((100 * failed) / of)} ${t(id === "replies_failed" ? "admin:metrics.of_replies" : "admin:metrics.of_calls")}`
        : "",
    lines,
    stacked: true,
    write: counted,
    nothing: failed === null ? t("admin:metrics.outside") : t("admin:metrics.no_failure"),
    ...(id === "calls_failed" && { list: "tool-calls" }),
  });
}
const durationsChart = (o: MetricsSeries): TimeChart =>
  time({
    id: "durations",
    title: t("admin:metrics.reply_duration"),
    figure: orNone(totalOf(o, "duration_p95"), writeSeconds),
    note: t("admin:metrics.duration_p95_help"),
    lines: (["duration_p50", "duration_p95", "duration_p99"] as const).map((id, i) =>
      lineOf(o, id, hueOf(i), { as: "line", ...(id === "duration_p95" && { name: t("admin:metrics.p95") }) }),
    ),
    clock: true,
    write: writeSeconds,
    ...nothingOf(o, "duration_p95"),
  });

/** What comes first, as bars. */
function rank(
  split: MetricsSplit | undefined,
  by: MetricsDimension,
  id: MetricsMeasure,
  o: Pick<RankChart, "id" | "title" | "write"> & Partial<RankChart>,
  failures?: MetricsMeasure,
): RankChart {
  return {
    kind: "rank",
    by,
    rows: (split?.rows ?? [])
      .filter(({ values }) => values[id])
      .map(({ key, label, values }) => ({
        key,
        name: dimensionName(by, key, label),
        value: values[id] ?? 0,
        ...(failures && { failed: values[failures] ?? 0 }),
      })),
    ...o,
  };
}
const TOP_TOOLS = { by: "tool", measures: ["calls", "calls_failed"] } as const;
const topTools = ({ series, splits }: Answers): RankChart =>
  rank(
    splits["tools"],
    "tool",
    "calls",
    {
      id: "tools",
      title: t("admin:metrics.top_tools"),
      figure: orNone(totalOf(series, "calls"), counted),
      note: t("admin:metrics.calls_note"),
      write: counted,
      ...nothingOf(series, "calls"),
    },
    "calls_failed",
  );
const TOP_ACCOUNTS = { by: "user", measures: ["tokens"] } as const;
const topAccounts = ({ series, splits }: Answers): RankChart =>
  rank(splits["accounts"], "user", "tokens", {
    id: "accounts",
    title: t("admin:metrics.accounts"),
    figure: orNone(totalOf(series, "users"), counted),
    note: t("admin:metrics.accounts_note", { all: counted(series.accounts) }),
    write: writeTokens,
    ...nothingOf(series, "tokens"),
  });

/** When people work: tokens by day of the week and hour. */
function hoursChart(hours: MetricsSeries): Chart {
  const rows = hourRows(hours);
  const all = rows.flatMap(({ name, cells }) => cells.map(({ value }, hour) => ({ name, hour, value })));
  const top = all.reduce<(typeof all)[number] | null>(
    (best, one) => (one.value > (best?.value ?? 0) ? one : best),
    null,
  );
  return {
    kind: "hours",
    id: "hours",
    title: t("admin:metrics.busy_hours"),
    figure: top ? `${top.name} ${t("admin:metrics.hour", { hour: top.hour })}` : "",
    note: top ? t("admin:metrics.busiest") : "",
    rows,
    ...nothingOf(hours, "tokens"),
  };
}

/** The measure chosen, whole or split, with the period before when it is whole. */
function chosenChart({ asked, series, splits }: Answers, { ranks, compared }: Around, id: string): TimeChart {
  const { figure, by, line } = asked;
  const { measure, dimensions } = choiceOf(figure);
  const as: Line["as"] = line || measure.level ? "line" : undefined;
  const split = by !== "" && by !== "type";
  const lines = split
    ? splitLines(splits["chosen"], by, figure, ranks, as)
    : by === "type"
      ? tokenTypes(series).map((one) => (as ? { ...one, as } : one))
      : [lineOf(series, figure, measure.failure ? "bad" : 1, as && { as })];
  const before = compared && by === "" ? series.before?.[figure] : null;
  const former: Line[] = before?.slots.some(Boolean)
    ? [
        {
          key: "before",
          name: t("admin:metrics.previous"),
          hue: "other",
          slots: before.slots,
          as: "line",
          dashed: true,
        },
      ]
    : [];
  const clock = measure.format === seconds;
  const max = measure.max?.(series);
  return time({
    id,
    title: t(measure.text),
    size: "tall",
    lines: [...lines, ...former],
    stacked: !as && by !== "",
    clock,
    write: plainly(measure),
    ...(max !== undefined && { max }),
    ...(dimensions.includes("tool") && { list: "tool-calls" as const }),
    ...nothingOf(series, figure),
  });
}
/** What the split asked for reads. */
const chosenNeeds = ({ figure, by }: Asked): Needs => ({
  measures: [figure, ...(by === "type" ? TYPES : [])],
  splits: by === "" || by === "type" ? {} : { chosen: { by, measures: [figure], drawn: true } },
  // Drawn beside the whole only.
  ...(by === "" && { before: [figure] }),
});

// ── Views ───────────────────────────────────────────────────────────────────
export const FIGURES = [
  "users",
  "messages",
  "tokens",
  "replies",
  "duration_p95",
  "replies_failed",
] as const satisfies readonly MetricsMeasure[];
export const bysOf = ({ measure, dimensions }: Choice): readonly By[] => [
  "",
  ...(measure.id === "tokens" ? (["type"] as const) : []),
  ...dimensions,
];

interface View {
  readonly text: TextKey;
  needs(asked: Asked): Needs;
  charts(o: Answers, around: Around): readonly Chart[];
}

const SERVER: readonly MetricsMeasure[] = ["cpu", "cpu_max", "memory", "disk"];
const several = ({ span }: Asked): boolean => span.days > 1;
const whole = (o: MetricsSeries, id: MetricsMeasure, title: string, note: string): TimeChart =>
  time({
    id,
    title,
    note,
    figure: orNone(totalOf(o, id), counted),
    lines: [lineOf(o, id, 1)],
    write: counted,
    ...nothingOf(o, id),
  });

const overview: View = {
  text: "admin:metrics.view.overview",
  needs(asked) {
    return {
      // The same whatever is chosen, so that the server has it at hand.
      measures: [...FIGURES, ...TYPES, "duration_p50", "duration_p99", "calls", ...SERVER],
      splits: {
        ...chosenNeeds(asked).splits,
        tools: TOP_TOOLS,
        ...(several(asked) ? {} : { accounts: TOP_ACCOUNTS }),
      },
      hours: several(asked),
      before: FIGURES,
    };
  },
  charts(o, around) {
    const { series, hours } = o;
    const load = (id: MetricsMeasure, hue: Hue, all: number): Line =>
      lineOf(series, id, hue, { as: "line", slots: scaled(slotsOf(series, id), all / 100) });
    return [
      chosenChart(o, around, "chosen"),
      durationsChart(series),
      topTools(o),
      hours ? hoursChart(hours) : topAccounts(o),
      time({
        id: "load",
        title: t("admin:metrics.server_load"),
        figure: inPercent(highest(slotsOf(series, "cpu_max"))),
        note: t("admin:metrics.cpu_highest"),
        lines: [load("cpu", 1, 100), load("memory", 2, series.memory_mb), load("disk", 3, series.disk_mb)],
        max: 100,
        write: inPercent,
        ...nothingOf(series, "cpu"),
      }),
    ];
  },
};

const usage: View = {
  text: "admin:metrics.usage",
  needs: (asked) => ({
    measures: [
      "tokens",
      ...TYPES,
      "cache_share",
      "users",
      "replies",
      "messages",
      "chats",
      "routines",
      "routines_ok",
      "routines_failed",
    ],
    splits: { accounts: TOP_ACCOUNTS, origins: { by: "origin", measures: ["replies"], drawn: true } },
    hours: several(asked),
  }),
  charts(o, { ranks }) {
    const { series, splits, hours, asked } = o;
    const shared = totalOf(series, "cache_share");
    const chats = totalOf(series, "chats");
    return [
      time({
        id: "types",
        title: t("admin:metrics.tokens"),
        size: "wide",
        figure: orNone(totalOf(series, "tokens"), writeTokens),
        note: shared === null ? "" : t("admin:metrics.cache_note", { share: inPercent(shared) }),
        lines: tokenTypes(series),
        stacked: true,
        write: writeTokens,
        ...nothingOf(series, "tokens"),
      }),
      topAccounts(o),
      ...(hours ? [hoursChart(hours)] : []),
      {
        ...whole(series, "users", t("admin:metrics.active_users"), ""),
        figure: counted(highest(slotsOf(series, "users"))),
        note: t(MOST[asked.span.step]),
      },
      time({
        id: "origins",
        title: t("admin:metrics.reply_origin"),
        figure: orNone(totalOf(series, "replies"), counted),
        note: t("admin:metrics.replies_note"),
        lines: splitLines(splits["origins"], "origin", "replies", ranks),
        stacked: true,
        write: counted,
        ...nothingOf(series, "replies"),
      }),
      time({
        id: "messages",
        title: t("admin:metrics.messages_chats"),
        figure: orNone(totalOf(series, "messages"), counted),
        note:
          chats === null
            ? t("admin:metrics.messages_note")
            : t("admin:metrics.chats_note", { n: counted(chats) }),
        lines: [lineOf(series, "messages", 1), lineOf(series, "chats", 2)].filter(
          ({ slots }) => slots.length,
        ),
        write: counted,
        ...nothingOf(series, "messages"),
      }),
      time({
        id: "routines",
        title: t("admin:metrics.routines"),
        figure: orNone(totalOf(series, "routines"), counted),
        note: t("admin:metrics.runs_note"),
        lines: [lineOf(series, "routines_ok", 3), lineOf(series, "routines_failed", "bad")],
        stacked: true,
        write: counted,
        ...nothingOf(series, "routines"),
      }),
    ];
  },
};
const MOST = {
  hour: "admin:metrics.most_hour",
  day: "admin:metrics.most_day",
  week: "admin:metrics.most_week",
} as const satisfies Record<Span["step"], TextKey>;

/** A bound, or both in the unit of the last one. */
function stretch(end: number, start?: number): string {
  const [size, unit] = end > 60 ? [60, "min"] : [1, "s"];
  return glued([(start === undefined ? [end] : [start, end]).map((v) => v / size).join("–"), unit]);
}
/** Names of the stretches of duration. */
const stretches = (): string[] => [
  t("admin:metrics.under", { time: stretch(DURATION_BOUNDS[0]) }),
  ...DURATION_BOUNDS.slice(1).map((end, i) => stretch(end, DURATION_BOUNDS[i])),
  t("admin:metrics.over", { time: stretch(DURATION_BOUNDS.at(-1) ?? 0) }),
];
const SHORT_S = 10;

const models: View = {
  text: "admin:metrics.view.models",
  needs: () => ({
    measures: [
      "replies",
      "replies_failed",
      "speed",
      "cache_share",
      "duration_p50",
      "duration_p95",
      "duration_p99",
    ],
    splits: { models: { by: "model", measures: ["replies", "speed", "cache_share"], drawn: true } },
    durations: true,
  }),
  charts({ series, splits, durations }, { ranks }) {
    const split = splits["models"];
    const byModel = (id: MetricsMeasure, as?: Line["as"]): Line[] =>
      splitLines(split, "model", id, ranks, as);
    const { runs = [], every = 1, durations: counts = [] } = durations ?? {};
    const groups = Map.groupBy(runs, ({ model }) => model);
    const all = counts.reduce((sum, n) => sum + n, 0);
    const short = counts
      .slice(0, DURATION_BOUNDS.findIndex((bound) => bound === SHORT_S) + 1)
      .reduce((sum, n) => sum + n, 0);
    return [
      time({
        id: "replies",
        title: t("admin:metrics.replies_by_model"),
        size: "wide",
        figure: orNone(totalOf(series, "replies"), counted),
        note: t("admin:metrics.replies_note"),
        lines: byModel("replies"),
        stacked: true,
        write: counted,
        ...nothingOf(series, "replies"),
      }),
      time({
        id: "speed",
        title: t("admin:metrics.speed"),
        figure: orNone(totalOf(series, "speed"), (v) => formatNumber(v, { maximumFractionDigits: 0 })),
        note: t("admin:metrics.speed_note"),
        lines: byModel("speed", "line"),
        write: (v) => formatNumber(v, { maximumFractionDigits: 0 }),
        ...nothingOf(series, "speed"),
      }),
      durationsChart(series),
      {
        kind: "cloud",
        id: "context",
        title: t("admin:metrics.by_context"),
        note: every > 1 ? t("admin:metrics.one_run_in", { n: every }) : t("admin:metrics.one_run"),
        lines: [...groups]
          .map(([key, own]) => ({
            key,
            name: dimensionName("model", key, key),
            hue: ranks.hue("model", key),
            runs: own,
            place: ranks.placeOf("model", key),
          }))
          .sort((a, b) => a.place - b.place),
      },
      {
        kind: "columns",
        id: "stretches",
        title: t("admin:metrics.durations"),
        figure: all ? inPercent((100 * short) / all) : "",
        note: t("admin:metrics.under_ten"),
        names: stretches(),
        values: counts,
        ...nothingOf(series, "duration_p95"),
      },
      time({
        id: "cache",
        title: t("admin:metrics.cache_share"),
        figure: orNone(totalOf(series, "cache_share"), inPercent),
        note: t("admin:metrics.cache_share_help"),
        lines: byModel("cache_share", "line"),
        max: 100,
        write: inPercent,
        ...nothingOf(series, "cache_share"),
      }),
      causes(series, "replies_failed", "replies"),
    ];
  },
};

const tools: View = {
  text: "admin:metrics.tools",
  needs: () => ({
    measures: ["calls", "calls_failed", "call_duration", "files"],
    splits: {
      calls: { by: "tool", measures: ["calls"], drawn: true },
      tools: TOP_TOOLS,
      slow: { by: "tool", measures: ["call_duration"] },
    },
  }),
  charts(o, { ranks }) {
    const { series, splits } = o;
    const files = Object.entries(series.measures.files?.parts ?? {}).sort(
      ([, a], [, b]) => (b.total ?? 0) - (a.total ?? 0),
    );
    const extension = choiceOf("files").measure.part;
    return [
      time({
        id: "calls",
        title: t("admin:metrics.calls_by_tool"),
        size: "wide",
        figure: orNone(totalOf(series, "calls"), counted),
        note: t("admin:metrics.calls_note"),
        lines: splitLines(splits["calls"], "tool", "calls", ranks),
        stacked: true,
        write: counted,
        list: "tool-calls",
        ...nothingOf(series, "calls"),
      }),
      topTools(o),
      rank(splits["slow"], "tool", "call_duration", {
        id: "slow",
        title: t("admin:metrics.slow_tools"),
        figure: orNone(totalOf(series, "call_duration"), writeSeconds),
        note: t("admin:metrics.call_duration"),
        write: writeSeconds,
        ...nothingOf(series, "calls"),
      }),
      causes(series, "calls_failed", "calls"),
      time({
        id: "files",
        title: t("admin:metrics.files"),
        figure: orNone(totalOf(series, "files"), counted),
        lines: gathered(files.map(([key, { slots }]) => ({ key, name: extension?.(key) ?? key, slots }))),
        stacked: true,
        write: counted,
        ...nothingOf(series, "files"),
      }),
    ];
  },
};
/** The first ones with a colour, the others added up. */
function gathered(all: readonly Pick<Line, "key" | "name" | "slots">[]): Line[] {
  const own = all.slice(0, CAUSES_SHOWN).map((one, i): Line => ({ ...one, hue: hueOf(i) }));
  const rest = all.slice(CAUSES_SHOWN);
  const [first] = rest;
  if (!first) return own;
  const slots = first.slots.map((_, i) => rest.reduce((sum, one) => sum + (one.slots[i] ?? 0), 0));
  return [
    ...own,
    { key: "others", name: t("admin:metrics.others", { n: rest.length }), hue: "other", slots },
  ];
}

/** When the disk is full if it goes on filling as it did over the period. */
function fullIn(disk: Slots, all: number, days: number): string {
  const [from, to] = [disk.findIndex((v) => v !== null), disk.findLastIndex((v) => v !== null)];
  const [first, last] = [disk[from] ?? 0, disk[to] ?? 0];
  if (days < TREND_DAYS || last <= first) return "";
  const lasted = ((to - from) * days) / disk.length;
  const left = ((all - last) * lasted) / (last - first);
  return left > YEAR
    ? t("admin:metrics.full_in_years", { count: Math.floor(left / YEAR) })
    : t("admin:metrics.full_in_days", { count: Math.ceil(left) });
}

const server: View = {
  text: "admin:metrics.server",
  needs: () => ({ measures: [...SERVER, "containers", "database", "app_memory"] }),
  charts({ series, asked }, { folders }) {
    const level = (
      id: MetricsMeasure,
      write: Write,
      more: Partial<TimeChart> & { readonly slots?: Slots; readonly title?: string } = {},
    ): TimeChart => {
      const { slots = slotsOf(series, id), ...own } = more;
      const last = slots.findLast((v) => v !== null) ?? null;
      const title = own.title ?? nameOf(id);
      return time({
        id,
        title,
        figure: orNone(last, write),
        lines: [lineOf(series, id, 1, { as: "area", slots, name: title })],
        write,
        ...own,
      });
    };
    const ofRoom = (id: "memory" | "disk", all: number): TimeChart => {
      const room = all / 1024;
      const text = inGigabytes(room);
      const note =
        id === "memory"
          ? t("admin:metrics.of", { all: text })
          : fullIn(slotsOf(series, id), all, asked.span.days);
      return level(id, inGigabytes, {
        slots: scaled(slotsOf(series, id), 1024),
        max: room * 1.08,
        limit: { at: room, text: t("admin:metrics.whole", { all: text }) },
        note,
      });
    };
    const sizes = folders.filter(({ bytes }) => bytes);
    return [
      time({
        id: "cpu",
        title: t("admin:metrics.cpu"),
        size: "wide",
        figure: orNone(totalOf(series, "cpu"), inPercent),
        note: t("admin:metrics.on_average"),
        lines: [
          lineOf(series, "cpu", 1, { as: "line", name: t("admin:metrics.average") }),
          lineOf(series, "cpu_max", 2, { as: "line", name: t("admin:metrics.maximum") }),
        ],
        max: 100,
        write: inPercent,
      }),
      ofRoom("memory", series.memory_mb),
      ofRoom("disk", series.disk_mb),
      {
        kind: "rank",
        id: "folders",
        title: t("admin:metrics.folders"),
        figure: sizeText(sizes.reduce((sum, { bytes }) => sum + (bytes ?? 0), 0)),
        rows: sizes
          .map(({ id, bytes }) => ({ key: id, name: t(FOLDERS[id].label), value: bytes ?? 0 }))
          .sort((a, b) => b.value - a.value)
          .slice(0, FOLDERS_SHOWN),
        write: sizeText,
      },
      level("containers", counted, { title: t("admin:metrics.sandboxes_running") }),
      level("database", inMegabytes),
      level("app_memory", inMegabytes, { title: t("admin:metrics.app_memory_title") }),
    ];
  },
};
const FOLDERS_SHOWN = 8;

const explore: View = {
  text: "admin:metrics.view.explore",
  needs(asked) {
    const { measures, splits, before } = chosenNeeds(asked);
    const { by, figure } = asked;
    const ranked: Needs["splits"] =
      by === "" || by === "type" ? undefined : { ranked: { by, measures: [figure] } };
    const top = choiceOf(figure).measure.top;
    return {
      measures: [...measures, ...(top ? [top] : [])],
      splits: { ...splits, ...ranked },
      ...(before && { before }),
    };
  },
  charts(o, around) {
    const { asked, series, splits } = o;
    const { by, figure } = asked;
    const { measure } = choiceOf(figure);
    const value = totalOf(series, figure);
    const written =
      value === null ? NO_FIGURE[0] : glued(measure.format(value, (id) => totalOf(series, id), series));
    const chart = { ...chosenChart(o, around, "chosen"), figure: written };
    if (by === "" || by === "type") return [chart];
    return [
      chart,
      rank(splits["ranked"], by, figure, {
        id: "ranked",
        title: t(BY_NAMES[by]),
        size: "wide",
        write: plainly(measure),
      }),
    ];
  },
};
export const BY_NAMES = {
  "": "admin:metrics.total",
  type: "admin:metrics.type",
  user: "admin:metrics.user",
  model: "admin:metrics.model",
  origin: "admin:metrics.origin",
  tool: "admin:metrics.tool",
} as const satisfies Record<By, TextKey>;

export const VIEWS: Readonly<Record<ViewId, View>> = { overview, usage, models, tools, server, explore };

/** The axis the charts of a period share. */
export function axisOf({ asked: { span }, series: { slots, elapsed } }: Answers): ChartAxis {
  const { title, name, short } = slotNames(span, slots);
  const days = span.step === "hour" && span.days > 1;
  return {
    count: slots.length,
    elapsed,
    step: span.step,
    title,
    name,
    short: days ? (slot) => weekday(slots[slot] ?? "") : short,
    ...(days && { named: (slot: number) => slot % 24 === 0 }),
  };
}

// ── The last minutes ────────────────────────────────────────────────────────
export function liveAxis({ step }: MetricsLive): ChartAxis {
  const count = LIVE_POINTS;
  const minute = 60 / step;
  const title = t("admin:metrics.now");
  return {
    count,
    elapsed: count,
    step: "live",
    title,
    name: (slot) =>
      slot < count - 1
        ? t("admin:metrics.ago", { time: seconds((count - 1 - slot) * step).join(" ") })
        : title,
    short: (slot) =>
      slot === count - 1 ? "0" : t("admin:metrics.minutes_ago", { n: Math.round((count - slot) / minute) }),
    named: (slot) => slot % (2 * minute) === 0,
  };
}
type Gauge = readonly [name: TextKey, points: Slots | undefined];
/** Gauges of the last ten minutes; what was not read yet stays empty. */
export function liveCharts(o: MetricsLive): Chart[] {
  const chart = (
    id: string,
    title: TextKey,
    gauges: readonly Gauge[],
    write: Write,
    more: Partial<TimeChart> = {},
  ): TimeChart => {
    const lines = gauges.map(([name, points = []], i): Line => ({
      key: name,
      name: t(name),
      hue: hueOf(i),
      as: write === counted ? "steps" : gauges.length > 1 ? "line" : "area",
      slots: [...Array<null>(Math.max(0, LIVE_POINTS - points.length)).fill(null), ...points],
    }));
    const figure = orNone(lines[0]?.slots.at(-1) ?? null, write);
    return time({ id, title: t(title), figure, lines, write, ...more });
  };
  const points = o.main?.points;
  const room = o.memory_mb / 1024;
  const perSecond: Write = (v) => glued([megabytes(v)[0], t("admin:metrics.megabytes_per_second")]);
  return [
    chart(
      "running",
      "admin:metrics.app_replies",
      [
        ["admin:metrics.replies", points?.replies],
        ["admin:metrics.subagents", points?.subagents],
        ["admin:metrics.routines", points?.routines],
      ],
      counted,
      { size: "wide" },
    ),
    chart("cpu", "admin:metrics.cpu", [["admin:metrics.cpu", o.machine.cpu]], inPercent, { max: 100 }),
    chart(
      "memory",
      "admin:metrics.memory",
      [["admin:metrics.memory", scaled(o.machine.memory, 1024)]],
      inGigabytes,
      {
        max: room * 1.08,
        limit: { at: room, text: t("admin:metrics.whole", { all: inGigabytes(room) }) },
      },
    ),
    chart(
      "disk",
      "admin:metrics.disk",
      [
        ["admin:metrics.disk_read", o.machine.disk_read],
        ["admin:metrics.disk_write", o.machine.disk_write],
      ],
      perSecond,
    ),
    chart(
      "connected",
      "admin:metrics.connected",
      [
        ["admin:metrics.app_tabs", points?.tabs],
        ["admin:metrics.app_terminals", points?.terminals],
        ["admin:metrics.app_tasks", points?.tasks],
      ],
      counted,
    ),
    chart(
      "app_memory",
      "admin:metrics.app_memory_title",
      [["admin:metrics.memory", points?.memory]],
      inMegabytes,
    ),
    chart(
      "app_files",
      "admin:metrics.app_files",
      [
        ["admin:metrics.app_files", points?.files],
        ["admin:metrics.app_threads", points?.threads],
      ],
      counted,
    ),
  ];
}
