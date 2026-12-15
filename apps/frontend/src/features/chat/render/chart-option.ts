// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/render/chart-option.ts — chart option without DOM nor interface language: tokens, theme and the formatters a caller gives (browser render and server SVG render). */
import type { Formats } from "@elpis/i18n";

/** Number and date conventions, plus the percent text, of the language a chart is drawn in. */
export interface ChartFormats extends Pick<Formats, "number" | "date"> {
  percent(value: string): string;
}

export type Option = Record<string, unknown>;

export interface Tokens {
  surface: string;
  ink: string;
  ink2: string;
  muted: string;
  grid: string;
  axis: string;
  track: string;
  up: string;
  down: string;
  neutral: string;
  gain: string;
  loss: string;
  series1: string;
  series1a: string;
  onhi: string;
  onlo: string;
  seq: string[];
  div: string[];
  palette: string[];
  [key: string]: unknown;
}

export interface Table {
  columns?: unknown[];
  rows?: unknown[][];
  truncated?: boolean;
}

export interface Kpi {
  label?: unknown;
  value?: unknown;
  delta?: unknown;
  sign?: string;
  ref?: unknown;
}

export interface MetaElpis {
  unit?: string;
  kind?: string;
  render?: string;
  height?: number;
  table?: Table;
  kpi?: Kpi[];
}

export interface RawOption {
  _elpis?: MetaElpis;
  title?: { text?: string };
  series?: Option[];
  xAxis?: Option & { data?: unknown[]; type?: string; boundaryGap?: boolean };
  tooltip?: Option;
  [key: string]: unknown;
}

export interface RenderOptions {
  height?: number;
  morph?: boolean;
  decal?: boolean;
}

export const TOKENS: Readonly<{ light: Tokens; dark: Tokens }> = {
  light: {
    surface: "#ffffff",
    ink: "#0f172a",
    ink2: "#475569",
    muted: "#cbd5e1",
    grid: "#e2e8f0",
    axis: "#cbd5e1",
    track: "#eef2f7",
    up: "#2a78d6",
    down: "#e34948",
    neutral: "#94a3b8",
    gain: "#0f8a3c",
    loss: "#d03b3b",
    series1: "#2a78d6",
    series1a: "rgba(42,120,214,0.18)",
    onhi: "#ffffff",
    onlo: "#0f172a",
    seq: ["#eef4fc", "#cde2fb", "#9ec5f4", "#6da7ec", "#3987e5", "#256abf", "#184f95", "#0d366b"],
    div: ["#256abf", "#86b6ef", "#f1f5f9", "#f2a3a2", "#c42f2e"],
    palette: ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4", "#008300", "#4a3aa7", "#e34948"],
  },
  dark: {
    surface: "#1e293b",
    ink: "#f1f5f9",
    ink2: "#cbd5e1",
    muted: "#475569",
    grid: "#334155",
    axis: "#475569",
    track: "#334155",
    up: "#3987e5",
    down: "#e66767",
    neutral: "#94a3b8",
    gain: "#2fbf5b",
    loss: "#e66767",
    series1: "#3987e5",
    series1a: "rgba(57,135,229,0.22)",
    onhi: "#0f172a",
    onlo: "#f1f5f9",
    seq: ["#24324a", "#13335c", "#184f95", "#256abf", "#3987e5", "#6da7ec", "#9ec5f4", "#cde2fb"],
    div: ["#3987e5", "#1c5cab", "#475569", "#a63a3a", "#e66767"],
    palette: ["#3987e5", "#d95926", "#199e70", "#c98500", "#d55181", "#008300", "#9085e9", "#e66767"],
  },
};

export const HEIGHT: Readonly<Record<string, number>> = {
  tree: 380,
  graph: 400,
  sankey: 380,
  chord: 400,
  treemap: 360,
  sunburst: 400,
  parallel: 340,
};

export function themeObject(tok: Tokens): Option {
  const axe = {
    axisLine: { lineStyle: { color: tok.axis } },
    axisTick: { lineStyle: { color: tok.axis } },
    axisLabel: { color: tok.ink2, fontSize: 11 },
    nameTextStyle: { color: tok.ink2, fontSize: 11 },
    splitLine: { lineStyle: { color: tok.grid, width: 1 } },
    splitArea: { show: false },
  };
  return {
    color: tok.palette,
    backgroundColor: "transparent",
    textStyle: { fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif', color: tok.ink },
    title: {
      textStyle: { color: tok.ink, fontSize: 14, fontWeight: 600 },
      subtextStyle: { color: tok.ink2, fontSize: 12 },
    },
    legend: {
      textStyle: { color: tok.ink2, fontSize: 12 },
      pageTextStyle: { color: tok.ink2 },
      inactiveColor: tok.muted,
    },
    tooltip: {
      backgroundColor: tok.surface,
      borderColor: tok.grid,
      borderWidth: 1,
      textStyle: { color: tok.ink, fontSize: 12 },
      extraCssText: "box-shadow:0 6px 20px rgba(0,0,0,.18);border-radius:8px;",
    },
    categoryAxis: { ...axe, splitLine: { show: false } },
    valueAxis: { ...axe, axisLine: { show: false }, axisTick: { show: false } },
    timeAxis: { ...axe, splitLine: { show: false } },
    logAxis: axe,
    dataZoom: {
      borderColor: tok.grid,
      fillerColor: tok.series1a,
      handleStyle: { color: tok.surface, borderColor: tok.axis },
      textStyle: { color: tok.ink2 },
      dataBackground: { lineStyle: { color: tok.axis }, areaStyle: { color: tok.grid } },
    },
    line: { symbol: "circle" },
    markLine: { label: { color: tok.ink2 } },
  };
}

const decimal = (f: ChartFormats, v: number, digits: number): string =>
  f.number(v, { maximumFractionDigits: digits });
const compact = (f: ChartFormats, v: number): string =>
  f.number(v, { notation: "compact", maximumFractionDigits: 1 });

export function formatValue(v: unknown, f: ChartFormats, unit?: string): string {
  if (v === null || v === undefined || v === "-" || Number.isNaN(Number(v))) return "—";
  const n = Number(v);
  const s = Math.abs(n) >= 1e5 ? compact(f, n) : decimal(f, n, 2);
  return unit ? s + " " + unit : s;
}

function fmtAxe(v: number, unit: string, f: ChartFormats): string {
  const s = Math.abs(v) >= 1e4 ? compact(f, v) : decimal(f, v, 2);
  return unit === "%" ? f.percent(s) : s;
}

/** Replaces the "@name" tokens with the colour of the current surface. */
function resolve(node: unknown, tok: Tokens): unknown {
  if (typeof node === "string" && node[0] === "@" && tok[node.slice(1)] !== undefined)
    return tok[node.slice(1)];
  if (Array.isArray(node)) return node.map((x) => resolve(x, tok));
  if (node && typeof node === "object") {
    const out: Option = {};
    for (const k of Object.keys(node)) out[k] = resolve((node as Option)[k], tok);
    return out;
  }
  return node;
}

/** Removes the "_…" hints before setOption. */
function prune(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(prune);
  if (node && typeof node === "object") {
    const out: Option = {};
    for (const k of Object.keys(node)) if (k[0] !== "_") out[k] = prune((node as Option)[k]);
    return out;
  }
  return node;
}

/** Option ready for ECharts: tokens resolved, formatters set here (never received from the server), aria. */
export function prepare(raw: RawOption, opts: RenderOptions, tok: Tokens, f: ChartFormats): Option {
  const unit = raw._elpis?.unit || "";
  const o = resolve(raw, tok) as RawOption;
  const axes = ([] as unknown[]).concat(
    o.xAxis || [],
    o.yAxis || [],
    o.parallelAxis || [],
  ) as (Option | null)[];
  for (const a of axes) {
    if (a && a._fmt)
      a.axisLabel = { ...(a.axisLabel as Option), formatter: (v: number) => fmtAxe(v, unit, f) };
    if (a && a._date)
      a.axisLabel = {
        ...(a.axisLabel as Option),
        formatter: (v: number) => f.date(new Date(v), { day: "numeric", month: "short" }),
      };
  }
  for (const s of o.series || []) {
    const lbl = s._lbl as { pct?: boolean; v?: number | null } | undefined;
    const label = s.label as Option | undefined;
    if (lbl && lbl.pct && label) {
      label.formatter = (p: { name: string; percent: number }) =>
        p.name + "\n" + f.percent(decimal(f, p.percent, 1));
    } else if (lbl && label) {
      const idx = lbl.v;
      label.formatter = (p: { value: unknown }) => {
        const v =
          idx === null || idx === undefined
            ? Array.isArray(p.value)
              ? (p.value[p.value.length - 1] as unknown)
              : p.value
            : (p.value as unknown[])[idx];
        return formatValue(v, f, unit === "%" ? "%" : "");
      };
    }
    if (opts.morph) s.universalTransition = { enabled: true };
  }
  if (o.tooltip && !o.tooltip.valueFormatter && !o.tooltip.formatter)
    o.tooltip.valueFormatter = (v: unknown) =>
      Array.isArray(v) ? v.map((x) => formatValue(x, f, unit)).join(" · ") : formatValue(v, f, unit);
  if (o.tooltip) o.tooltip.confine = true;
  o.aria = { enabled: true, decal: { show: !!opts.decal } };
  return prune(o) as Option;
}
