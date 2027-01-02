// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/charts.ts — console › Metrics: a chart as what it says, apart from how it is drawn: its series, the words of a point, its table. */
import { sansFormule } from "@elpis/common/csv";
import type { MetricsDimension, MetricsDurations, MetricsStep } from "@elpis/contracts";
import type { InjectionKey, Ref, ShallowRef } from "vue";

import { formatNumber } from "../../platform/format";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { glued, seconds, tokens } from "./figures";
import type { Slots } from "./figures";
import { dimensionName, originName } from "./measure-rows";
import type { HourRow } from "./measure-rows";

/** One of the five colours an account, a model or a tool keeps everywhere; grey for the others, red for failures. */
export type Hue = 1 | 2 | 3 | 4 | 5 | "other" | "bad";
export const hueOf = (rank: number): Hue => ([1, 2, 3, 4, 5] as const)[rank] ?? "other";
export const hueColor = (hue: Hue): string => `var(--ch-${hue})`;
export type Write = (v: number) => string;
export const writeTokens: Write = (v) => glued(tokens(v));
export const writeSeconds: Write = (v) => glued(seconds(v));
export const counted: Write = (v) => formatNumber(v, { maximumFractionDigits: 1 });

/** Slots that the charts of a page share. */
export interface ChartAxis {
  readonly count: number;
  readonly elapsed: number;
  readonly step: MetricsStep | "live";
  readonly title: string;
  name(slot: number): string;
  short(slot: number): string;
  /** Whether a slot has its name under it; without it, as many as there is room for. */
  readonly named?: (slot: number) => boolean;
}

export interface Line {
  readonly key: string;
  readonly name: string;
  readonly hue: Hue;
  readonly slots: Slots;
  /** Bars without it. */
  readonly as?: "line" | "area" | "steps" | undefined;
  /** The period before. */
  readonly dashed?: true;
}
interface Base {
  readonly id: string;
  readonly title: string;
  readonly figure?: string;
  readonly note?: string;
  readonly size?: "wide" | "tall";
  /** Said instead of the chart when there is nothing to draw. */
  readonly nothing?: string;
}
export interface TimeChart extends Base {
  readonly kind: "time";
  readonly lines: readonly Line[];
  readonly stacked?: boolean;
  readonly write: Write;
  /** Its values are seconds. */
  readonly clock?: boolean;
  readonly max?: number;
  readonly limit?: { readonly at: number; readonly text: string };
  /** List an hour of it opens. */
  readonly list?: "runs" | "tool-calls";
}
export interface RankChart extends Base {
  readonly kind: "rank";
  /** What a click on a bar keeps the page to. */
  readonly by?: MetricsDimension;
  readonly rows: readonly {
    readonly key: string;
    readonly name: string;
    readonly value: number;
    readonly failed?: number;
  }[];
  readonly write: Write;
}
export interface ColumnsChart extends Base {
  readonly kind: "columns";
  readonly names: readonly string[];
  readonly values: readonly number[];
}
type DrawnRun = MetricsDurations["runs"][number];
export interface CloudChart extends Base {
  readonly kind: "cloud";
  readonly lines: readonly {
    readonly key: string;
    readonly name: string;
    readonly hue: Hue;
    readonly runs: readonly DrawnRun[];
  }[];
}
interface HoursChart extends Base {
  readonly kind: "hours";
  readonly rows: readonly HourRow[];
}
export type Chart = TimeChart | RankChart | ColumnsChart | CloudChart | HoursChart;
export type DrawnChart = Exclude<Chart, HoursChart>;

export function isEmpty(chart: Chart): boolean {
  if (chart.kind === "time")
    // A gauge at zero is a figure; counts that are all zero are nothing.
    return !chart.lines.some(
      ({ slots, dashed, as }) => !dashed && slots.some(as ? (v) => v !== null : Boolean),
    );
  if (chart.kind === "columns") return !chart.values.some(Boolean);
  if (chart.kind === "hours") return !chart.rows.some(({ cells }) => cells.some(({ share }) => share));
  return !(chart.kind === "rank" ? chart.rows : chart.lines).length;
}
/** Series that can be hidden one by one. */
export const legendOf = (chart: Chart): readonly (Pick<Line, "key" | "name" | "hue"> & Partial<Line>)[] =>
  "lines" in chart && chart.lines.length > 1 ? chart.lines : [];
/** The chart without the series hidden; one left alone has no name to bring it back with, and stays. */
export function without<T extends DrawnChart>(chart: T, hidden: ReadonlySet<string>): T {
  if (!("lines" in chart) || !hidden.size || !legendOf(chart).length) return chart;
  return { ...chart, lines: chart.lines.filter(({ key }) => !hidden.has(key)) } as T;
}

// ── A point under the pointer ───────────────────────────────────────────────
export interface Tip {
  readonly x: number;
  readonly y: number;
  readonly title: string;
  readonly lines: readonly {
    readonly name: string;
    readonly value: string;
    readonly hue?: Hue;
    readonly dashed?: true;
  }[];
  readonly hint?: string;
}
type Words = Omit<Tip, "x" | "y">;
/** What the charts of a page share: the slot and the point under the pointer. */
interface Pointed {
  readonly slot: Ref<number | null>;
  readonly tip: ShallowRef<Tip | null>;
}
export const POINTED: InjectionKey<Pointed> = Symbol("elpis:charts");

const HINTS: Readonly<Record<ChartAxis["step"], TextKey | null>> = {
  live: null,
  hour: "admin:metrics.hint.list",
  day: "admin:metrics.hint.day",
  week: "admin:metrics.hint.week",
};
const said = (v: number | null | undefined, write: Write): string =>
  v === null || v === undefined ? "–" : write(v);

/** What a point says: a slot, a bar, a stretch, or the run `of` a series. */
export function wordsOf(chart: DrawnChart, axis: ChartAxis, at: number, of = 0): Words {
  if (chart.kind === "time") {
    const { lines, stacked, write } = chart;
    const now = lines.filter(({ dashed }) => !dashed);
    const all = now.reduce((sum, { slots }) => sum + (slots[at] ?? 0), 0);
    const total = stacked && now.length > 1 ? [{ name: t("admin:metrics.total"), value: write(all) }] : [];
    const hint = HINTS[axis.step];
    return {
      title: axis.name(at),
      lines: [
        ...total,
        ...lines.map(({ name, hue, slots, dashed }) => ({
          name,
          value: said(slots[at], write),
          hue,
          ...(dashed && { dashed }),
        })),
      ],
      ...(hint && { hint: t(hint) }),
    };
  }
  if (chart.kind === "rank") {
    const row = chart.rows[at];
    return {
      title: row?.name ?? "",
      lines: [
        { name: chart.title, value: said(row?.value, chart.write), hue: 1 },
        ...(row?.failed
          ? [{ name: t("admin:metrics.failures"), value: counted(row.failed), hue: "bad" as const }]
          : []),
      ],
      ...(chart.by && { hint: t("admin:metrics.hint.filter") }),
    };
  }
  if (chart.kind === "columns")
    return {
      title: chart.names[at] ?? "",
      lines: [{ name: t("admin:metrics.replies"), value: said(chart.values[at], counted), hue: 1 }],
    };
  const line = chart.lines[of];
  const run = line?.runs[at];
  if (!line || !run) return { title: "", lines: [] };
  return {
    title: `${run.username || dimensionName("user", "", "")}, ${originName(run.kind)}`,
    lines: [
      { name: line.name, value: writeSeconds(run.seconds), hue: line.hue },
      { name: t("admin:metrics.input"), value: writeTokens(run.input_tokens) },
      { name: t("admin:metrics.tools"), value: counted(run.tool_calls) },
    ],
    hint: t("admin:metrics.hint.run"),
  };
}

// ── The same as a table ─────────────────────────────────────────────────────
type CellValue = string | number | null;
interface ChartTable {
  readonly head: readonly string[];
  readonly rows: readonly (readonly CellValue[])[];
}
const LISTED = 50;

/** The figures of a chart, the latest or the largest first; `raw`: as numbers, in order, for a file. */
export function tableOf(chart: Chart, axis: ChartAxis, raw = false): ChartTable {
  const cell = (v: number | null | undefined, write: Write): CellValue =>
    raw ? (v ?? null) : said(v, write);
  if (chart.kind === "time") {
    const slots = Array.from({ length: axis.elapsed }, (_, i) => i);
    const { lines, write } = chart;
    return {
      head: [t("admin:metrics.slot"), ...lines.map(({ name }) => name)],
      rows: (raw ? slots : slots.reverse()).map((i) => [
        axis.name(i),
        ...lines.map((line) => cell(line.slots[i], write)),
      ]),
    };
  }
  if (chart.kind === "rank") {
    const failing = chart.rows.some(({ failed }) => failed !== undefined);
    return {
      head: ["", chart.title, ...(failing ? [t("admin:metrics.failures")] : [])],
      rows: chart.rows.map(({ name, value, failed }) => [
        name,
        cell(value, chart.write),
        ...(failing ? [cell(failed, counted)] : []),
      ]),
    };
  }
  if (chart.kind === "columns")
    return {
      head: [t("admin:metrics.duration"), t("admin:metrics.replies")],
      rows: chart.names.map((name, i) => [name, cell(chart.values[i], counted)]),
    };
  if (chart.kind === "hours")
    return {
      head: ["", ...Array.from({ length: 24 }, (_, hour) => t("admin:metrics.hour", { hour }))],
      rows: chart.rows.map(({ name, cells }) => [
        name,
        ...cells.map(({ value }) => cell(value, writeTokens)),
      ]),
    };
  const runs = chart.lines.flatMap((line) => line.runs).sort((a, b) => b.seconds - a.seconds);
  return {
    head: [
      t("admin:metrics.user"),
      t("admin:metrics.model"),
      t("admin:metrics.input"),
      t("admin:metrics.duration"),
    ],
    rows: (raw ? runs : runs.slice(0, LISTED)).map((run) => [
      run.username,
      run.model,
      cell(run.input_tokens, writeTokens),
      cell(run.seconds, writeSeconds),
    ]),
  };
}

/** Text of a spreadsheet, where no name is a formula; the mark at its start says it is UTF-8. */
export function csvOf(tables: readonly { readonly title: string; readonly table: ChartTable }[]): string {
  const line = (cells: readonly CellValue[]): string =>
    cells.map((v) => `"${sansFormule(v, String(v ?? "")).replaceAll('"', '""')}"`).join();
  const parts = tables.map(({ title, table }) =>
    [...(tables.length > 1 ? [line([title])] : []), line(table.head), ...table.rows.map(line), ""].join(
      "\r\n",
    ),
  );
  return `\ufeff${parts.join("\r\n")}`;
}
