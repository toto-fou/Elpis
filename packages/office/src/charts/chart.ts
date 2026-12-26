// SPDX-License-Identifier: MIT
/** packages/office/src/charts/chart.ts — a chart of the chart tools (an ECharts option) read as what a native Office chart can draw; what it cannot stays a picture. */
import { isFields } from "../input/fields";
import type { Fields, Notes } from "../input/fields";
import type { Run } from "../text/inline";
import { labels } from "../text/language";
import type { Language } from "../text/language";
import { besideNumbers, extentOf, numberStyle, shortDay, writeNumber } from "../text/number";

export type ChartKind =
  "column" | "bar" | "line" | "area" | "pie" | "doughnut" | "radar" | "scatter" | "bubble";
/** What a series is there for: data by default, else a gain, a loss, a level, a target line, an invisible spacer, or labels alone. */
type SeriesRole = "data" | "positive" | "negative" | "total" | "reference" | "hidden" | "labels";

export interface ChartSeries {
  name: string;
  values: readonly (number | null)[];
  role?: SeriesRole;
  /** Horizontal positions, then sizes, of the points of a cloud. */
  xs?: readonly number[];
  sizes?: readonly number[];
  /** Labels written as they are, one per point. */
  texts?: readonly (string | null)[];
  /** The points kept in colour when the others are greyed. */
  highlighted?: ReadonlySet<number>;
  trend?: boolean;
}

export interface Chart {
  kind: ChartKind;
  title: string;
  unit: string;
  /** The values are parts of 1, shown as percentages. */
  share?: boolean;
  categories: readonly string[];
  series: readonly ChartSeries[];
  stack?: "stacked" | "percent";
  smooth?: boolean;
  /** Bars that touch: a distribution. */
  dense?: boolean;
  /** The values are days, shown between these two. */
  days?: readonly [from: number, to: number];
  axes?: { x: string; y: string };
  showValues?: boolean;
}

export interface Tile {
  label: string;
  value: string;
  change: string;
  /** Good news, bad news, or neither. */
  tone: "good" | "bad" | "neutral";
  note: string;
}

/** What is said under a key figure: an arrow, its change, what it is compared with. */
export function newsOf({ change, note }: Tile): Run[] {
  const arrow = /^\s*\+/u.test(change) ? "▲ " : /^\s*[-−]/u.test(change) ? "▼ " : "";
  return [
    ...(arrow ? [{ text: arrow, symbol: true }] : []),
    ...(change ? [{ text: change, bold: true }] : []),
    ...(note ? [{ text: change ? `  ${note}` : note }] : []),
  ];
}

/** What a chart reference becomes in a file. */
type Figure = { title: string; unit: string } & (
  | { form: "chart"; chart: Chart }
  | { form: "tiles"; tiles: Tile[] }
  | { form: "table"; columns: string[]; rows: unknown[][] }
  | { form: "picture"; option: Fields }
);

const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const fieldsOf = (value: unknown): Fields => {
  const first = Array.isArray(value) ? (value[0] as unknown) : value;
  return isFields(first) ? first : {};
};
const textOf = (value: unknown): string =>
  typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";

/** A number of the option: alone, or in {value}; "-" is a gap. */
function numberOf(item: unknown): number | null {
  const value = isFields(item) ? item["value"] : item;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
const numbersOf = (series: Fields): (number | null)[] => listOf(series["data"]).map(numberOf);

/** Title and unit as one line: "Revenue (k€)"; a unit shown beside the numbers is not repeated. */
export function captionOf(figure: { title: string; unit: string }): string {
  const { title, unit } = figure;
  if (!unit || besideNumbers(unit) || title.toLowerCase().includes(unit.toLowerCase())) return title;
  return title ? `${title} (${unit})` : unit;
}

/** The line above a chart whose title is already said: its unit alone, "En k€". */
export const unitLine = (unit: string, language: Language): string =>
  !unit || besideNumbers(unit) ? "" : `${labels(language).in} ${unit}`;

/** Local midnight in milliseconds, whatever the time zone it was computed in → day number. */
const dayOf = (milliseconds: number): number => Math.floor(milliseconds / 86_400_000 + 0.5) + 25_569;

type Base = Pick<Chart, "title" | "unit">;

/** Steps that lead from one level to another, as stacked columns on an invisible spacer. */
function waterfall(
  series: readonly Fields[],
  categories: string[],
  base: Base,
  language: Language,
): Chart | null {
  const [, gains = {}, losses = {}, totals = {}] = series;
  const [up, down, levels] = [numbersOf(gains), numbersOf(losses), numbersOf(totals)];
  const steps = categories.map((_, i) => levels[i] ?? up[i] ?? -(down[i] ?? 0));
  const style = numberStyle(steps, base.unit, language);
  const drawn: { spacer: number | null; height: number; role: SeriesRole; top: number; text: string }[] = [];
  let level = 0;
  for (const [i, step] of steps.entries()) {
    const isLevel = typeof levels[i] === "number";
    const from = isLevel ? 0 : level;
    const to = isLevel ? step : level + step;
    // One step across zero is drawn in two parts, which a stack keeps on each side of the axis.
    if (from * to < 0) return null;
    const [near, far] = Math.abs(from) < Math.abs(to) ? [from, to] : [to, from];
    drawn.push({
      spacer: isLevel || near === 0 ? null : near,
      height: isLevel ? step : far - near,
      role: isLevel ? "total" : step >= 0 ? "positive" : "negative",
      top: Math.max(from, to),
      text: `${!isLevel && step > 0 ? "+" : ""}${writeNumber(step, style, language)}`,
    });
    level = to;
  }
  const only = (name: string, role: SeriesRole): ChartSeries => ({
    name,
    role,
    values: drawn.map((step) => (step.role === role ? step.height : null)),
  });
  return {
    ...base,
    kind: "column",
    stack: "stacked",
    categories,
    series: [
      { name: "Base", values: drawn.map((step) => step.spacer), role: "hidden" },
      only("Total", "total"),
      only("+", "positive"),
      only("−", "negative"),
      {
        name: "Σ",
        values: drawn.map((step) => step.top),
        role: "labels",
        texts: drawn.map((step) => step.text),
      },
    ],
  };
}

/** The first value several lists have at a rank. */
const firstAt = (lists: readonly (readonly (number | null)[])[], i: number): number | null =>
  lists.map((list) => list[i]).find((value) => typeof value === "number") ?? null;

/** Tasks over time, as horizontal bars after an invisible spacer that ends on their first day. */
function schedule(
  series: readonly Fields[],
  categories: string[],
  base: Base,
  language: Language,
): Chart | null {
  const groups = series.flatMap((s, i) =>
    i % 2 === 1
      ? [{ start: numbersOf(series[i - 1] ?? {}), span: numbersOf(s), name: textOf(s["name"]) }]
      : [],
  );
  const starts = categories.map((_, i) => {
    const start = firstAt(
      groups.map((g) => g.start),
      i,
    );
    return start === null ? null : dayOf(start);
  });
  const lengths = groups.map((g) =>
    g.span.map((v) => (v === null ? null : Math.max(1, Math.round(v / 86_400_000)))),
  );
  const ends = starts.map((start, i) => {
    const length = firstAt(lengths, i);
    return start === null || length === null ? null : start + length;
  });
  const [from, to] = extentOf([...starts, ...ends]);
  if (from > to) return null;
  const texts = starts.map((start, i) => {
    const end = ends[i] ?? null;
    if (start === null || end === null) return null;
    return end - start === 1
      ? shortDay(start, language)
      : `${shortDay(start, language)} – ${shortDay(end - 1, language)}`;
  });
  return {
    ...base,
    unit: "",
    kind: "bar",
    stack: "stacked",
    categories,
    days: [from, to + Math.ceil((to - from) * 0.22)],
    series: [
      { name: "Start", values: starts, role: "hidden" },
      ...groups.map((g, i) => ({ name: g.name, values: lengths[i] ?? [] })),
      { name: "Dates", values: starts.map((v) => (v === null ? null : 1)), role: "hidden", texts },
    ],
  };
}

function cloud(
  option: Fields,
  series: readonly Fields[],
  base: Base,
  kind: "scatter" | "bubble",
): Chart | null {
  const [xAxis, yAxis] = [fieldsOf(option["xAxis"]), fieldsOf(option["yAxis"])];
  if (xAxis["type"] === "time") return null;
  const read: ChartSeries[] = [];
  for (const s of series.filter((one) => one["type"] === "scatter")) {
    const points = listOf(s["data"])
      .map((d) => listOf(isFields(d) ? d["value"] : d).map(numberOf))
      .filter((p): p is number[] => p.length >= 2 && p.every((n) => n !== null));
    if (points.length > 0)
      read.push({
        name: textOf(s["name"]),
        xs: points.map((p) => p[0] ?? 0),
        values: points.map((p) => p[1] ?? 0),
        ...(kind === "bubble" ? { sizes: points.map((p) => p[2] ?? 1) } : {}),
      });
  }
  const [first] = read;
  if (first === undefined) return null;
  const trend = series.find((s) => s["type"] === "line");
  if (trend && read.length === 1) first.trend = true;
  else if (trend) {
    const ends = listOf(trend["data"]).map((p) => listOf(p).map((n) => numberOf(n) ?? 0));
    read.push({
      name: textOf(trend["name"]),
      role: "reference",
      xs: ends.map((p) => p[0] ?? 0),
      values: ends.map((p) => p[1] ?? 0),
    });
  }
  const across = extentOf(read.flatMap((s) => s.xs ?? []));
  for (const line of targets(series[0] ?? {}))
    read.push({
      name: line.name,
      role: "reference",
      xs: across,
      values: [line.value, line.value],
      texts: [null, line.name],
    });
  // Office draws no line in a chart of bubbles.
  if (kind === "bubble" && read.some((s) => s.role === "reference")) return null;
  return {
    ...base,
    kind,
    categories: [],
    series: read,
    axes: { x: textOf(xAxis["name"]), y: textOf(yAxis["name"]) },
  };
}

/** Target lines drawn across a chart. */
function targets(series: Fields): { name: string; value: number }[] {
  return listOf(fieldsOf(series["markLine"])["data"]).flatMap((line) => {
    const { yAxis, xAxis, name } = fieldsOf(line);
    const value = numberOf(yAxis) ?? numberOf(xAxis);
    return value === null ? [] : [{ value, name: textOf(name) }];
  });
}

function cartesian(option: Fields, series: readonly Fields[], base: Base, source: string): Chart | null {
  const [xAxis, yAxis] = [fieldsOf(option["xAxis"]), fieldsOf(option["yAxis"])];
  const horizontal = yAxis["type"] === "category";
  const categories = listOf((horizontal ? yAxis : xAxis)["data"]).map(textOf);
  const drawn = series.filter((s) => !s["silent"]);
  const [first] = drawn;
  if (categories.length === 0 || first === undefined) return null;
  const lines = targets(first);
  // A horizontal bar chart has no line series to carry a target.
  if (horizontal && lines.length > 0) return null;
  const isBar = first["type"] === "bar";
  const percent = (horizontal ? xAxis : yAxis)["max"] === 100 && base.unit === "%";
  const stacked = drawn.some((s) => s["stack"]);
  const trends = new Set(
    series.filter((s) => s["silent"]).map((s) => textOf(s["name"]).replace(/^\S+\s/u, "")),
  );
  return {
    ...base,
    kind: isBar ? (horizontal ? "bar" : "column") : drawn.some((s) => s["areaStyle"]) ? "area" : "line",
    categories,
    ...(stacked ? { stack: percent ? "percent" : "stacked" } : {}),
    ...(drawn.some((s) => s["smooth"]) ? { smooth: true } : {}),
    ...(drawn.some((s) => fieldsOf(s["label"])["show"]) ? { showValues: true } : {}),
    ...(source === "histogram" ? { dense: true, axes: { x: textOf(xAxis["name"]), y: "" } } : {}),
    series: [
      ...drawn.map((s): ChartSeries => {
        const data = listOf(s["data"]);
        const greyed = data.some((d) => isFields(d) && fieldsOf(d["itemStyle"])["color"] === "@muted");
        const name = textOf(s["name"]);
        return {
          name,
          values: data.map(numberOf),
          ...(greyed ? { highlighted: new Set(data.flatMap((d, i) => (isFields(d) ? [] : [i]))) } : {}),
          ...(trends.has(name) && !stacked ? { trend: true } : {}),
        };
      }),
      ...lines.map(({ name, value }): ChartSeries => ({
        name,
        role: "reference",
        values: categories.map(() => value),
        texts: categories.map((_, i) => (i === categories.length - 1 ? name : null)),
      })),
    ],
  };
}

function nativeChart(option: Fields, source: string, base: Base, language: Language): Chart | null {
  const series = listOf(option["series"]).filter(isFields);
  const [first = {}] = series;
  switch (source) {
    case "pie":
    case "donut": {
      const parts = listOf(first["data"]).filter(isFields);
      if (parts.length === 0) return null;
      return {
        ...base,
        kind: source === "pie" ? "pie" : "doughnut",
        categories: parts.map((p) => textOf(p["name"])),
        series: [{ name: textOf(first["name"]), values: parts.map(numberOf) }],
      };
    }
    case "radar": {
      const axes = listOf(fieldsOf(option["radar"])["indicator"]).map((a) => textOf(fieldsOf(a)["name"]));
      const profiles = listOf(first["data"]).filter(isFields);
      if (axes.length === 0 || profiles.length === 0) return null;
      return {
        ...base,
        kind: "radar",
        categories: axes,
        series: profiles.map((p) => ({ name: textOf(p["name"]), values: listOf(p["value"]).map(numberOf) })),
      };
    }
    case "scatter":
    case "bubble":
      return cloud(option, series, base, source);
    case "waterfall":
      return waterfall(series, listOf(fieldsOf(option["xAxis"])["data"]).map(textOf), base, language);
    case "gantt":
      return schedule(series, listOf(fieldsOf(option["yAxis"])["data"]).map(textOf), base, language);
    case "bar":
    case "line":
    case "area":
    case "histogram":
      return cartesian(option, series, base, source);
    default:
      return null;
  }
}

/** What a stored chart becomes in a file: a native chart when Office can draw it, tiles, a table, else a picture. */
export function readFigure(option: Fields, language: Language, notes: Notes): Figure {
  const about = fieldsOf(option["_elpis"]);
  const kind = textOf(about["kind"]);
  const base = { title: textOf(fieldsOf(option["title"])["text"]), unit: textOf(about["unit"]) };
  if (about["render"] === "kpi")
    return {
      ...base,
      form: "tiles",
      tiles: listOf(about["kpi"]).map((item) => {
        const { label, value, delta, sign, ref } = fieldsOf(item);
        return {
          label: textOf(label),
          value: textOf(value),
          change: textOf(delta),
          tone: sign === "up" ? "good" : sign === "down" ? "bad" : "neutral",
          note: textOf(ref),
        };
      }),
    };
  const table = fieldsOf(about["table"]);
  if (about["render"] === "table")
    return {
      ...base,
      form: "table",
      columns: listOf(table["columns"]).map(textOf),
      rows: listOf(table["rows"]).map(listOf),
    };
  const chart = nativeChart(option, kind, base, language);
  if (chart !== null) {
    const series = listOf(option["series"]).filter(isFields);
    const lost = [
      ...(series.some((s) => s["step"]) ? ["its steps are drawn as plain lines"] : []),
      ...(chart.stack && series.some((s) => s["type"] === "line" && s["silent"])
        ? ["it has no trend line: Office draws none on stacked series"]
        : []),
    ];
    for (const what of lost) notes.warn(`chart '${base.title || kind}': ${what}`);
    return { ...base, unit: chart.unit, form: "chart", chart };
  }
  notes.warn(
    `chart '${base.title || kind}' is drawn as shapes: Office has no chart of this kind, its data cannot be edited there`,
  );
  return { ...base, form: "picture", option };
}
