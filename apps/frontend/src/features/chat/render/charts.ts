// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/render/charts.ts — chat charts (`chart_<type>` tools) with ECharts: light/dark colour tokens, formatting set client-side, card (morph, table, PNG, enlarge), KPI and escaped HTML tables. */
import { findLanguage } from "@elpis/i18n";

import { formatDate, formatNumber } from "../../../platform/format.ts";
import { formatValue, HEIGHT, prepare, TOKENS, themeObject } from "./chart-option.ts";
import type { ChartFormats, RawOption, RenderOptions, Table, Tokens } from "./chart-option.ts";
import { activeLanguage, t } from "../../../platform/i18n.ts";
import type { TextKey } from "../../../platform/i18n.ts";
import { log } from "../../../platform/log";

interface EchartsChart {
  setOption(option: unknown, opts?: { notMerge?: boolean }): void;
  resize(): void;
  getWidth(): number;
  getHeight(): number;
  dispose(): void;
  getDataURL(opts: { type: string; pixelRatio: number; backgroundColor: string }): string;
}

interface Echarts {
  registerTheme(name: string, theme: unknown): void;
  init(el: HTMLElement, theme: string, opts: { renderer: string; locale: string }): EchartsChart;
}

interface Host extends HTMLElement {
  __raw?: RawOption;
  __opts?: RenderOptions;
  __chart?: EchartsChart | null;
  __ro?: ResizeObserver | null;
}

const KIND_LABELS = {
  bar: "chat:charts.kind.bar",
  line: "chat:charts.kind.line",
  area: "chat:charts.kind.area",
  stream: "chat:charts.kind.stream",
  radar: "chat:charts.kind.radar",
  polar_bar: "chat:charts.kind.polar_bar",
  waterfall: "chat:charts.kind.waterfall",
  pie: "chat:charts.kind.pie",
  donut: "chat:charts.kind.donut",
  rose: "chat:charts.kind.rose",
  treemap: "chat:charts.kind.treemap",
  sunburst: "chat:charts.kind.sunburst",
  funnel: "chat:charts.kind.funnel",
  histogram: "chat:charts.kind.histogram",
  boxplot: "chat:charts.kind.boxplot",
  scatter: "chat:charts.kind.scatter",
  bubble: "chat:charts.kind.bubble",
  heatmap: "chat:charts.kind.heatmap",
  calendar: "chat:charts.kind.calendar",
  parallel: "chat:charts.kind.parallel",
  sankey: "chat:charts.kind.sankey",
  chord: "chat:charts.kind.chord",
  graph: "chat:charts.kind.graph",
  tree: "chat:charts.kind.tree",
  gantt: "chat:charts.kind.gantt",
  candlestick: "chat:charts.kind.candlestick",
  gauge: "chat:charts.kind.gauge",
  progress: "chat:charts.kind.progress",
  kpi: "chat:charts.kind.kpi",
  table: "chat:charts.kind.table",
} as const satisfies Record<string, TextKey>;

const echarts = (): Echarts | undefined => (globalThis as { echarts?: Echarts }).echarts;

function isDark(): boolean {
  try {
    return document.body.classList.contains("elpis-dark-surface");
  } catch (err) {
    log.debug("[chat] theme probe failed", err);
    return false;
  }
}

const tokens = (): Tokens => (isDark() ? TOKENS.dark : TOKENS.light);

/** Conventions of the interface language, read at each render (a change of language follows). */
const FORMATS: ChartFormats = {
  number: formatNumber,
  date: formatDate,
  percent: (value) => t("chat:charts.percent", { value }),
};

/** A value as the chart tooltips and tables show it. */
export const fmt = (v: unknown, unit?: string): string => formatValue(v, FORMATS, unit);

let savedThemes = false;
function saveThemes(): void {
  const e = echarts();
  if (savedThemes || !e) return;
  e.registerTheme("elpis-light", themeObject(TOKENS.light));
  e.registerTheme("elpis-dark", themeObject(TOKENS.dark));
  savedThemes = true;
}

/** Kind of a chart as a word, `chart` when unknown. */
const kindLabel = (kind: string): string =>
  t(
    Object.hasOwn(KIND_LABELS, kind)
      ? KIND_LABELS[kind as keyof typeof KIND_LABELS]
      : "chat:charts.kind.chart",
  );

function escape(s: unknown): string {
  return String(s === null || s === undefined ? "" : s).replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c,
  );
}

function renderKpi(host: HTMLElement, raw: RawOption): void {
  const dark = isDark();
  const card = dark ? "border-slate-700" : "border-slate-200";
  const sub = dark ? "text-slate-400" : "text-slate-500";
  const title =
    raw.title && raw.title.text
      ? `<div class="text-sm font-semibold mb-2">${escape(raw.title.text)}</div>`
      : "";
  host.style.height = "";
  host.innerHTML =
    title +
    '<div class="grid gap-2" style="grid-template-columns:repeat(auto-fit,minmax(140px,1fr))">' +
    (raw._elpis?.kpi || [])
      .map(
        (k) => `
            <div class="rounded-lg border ${card} px-3 py-2">
                <div class="text-xs ${sub}">${escape(k.label)}</div>
                <div class="text-2xl font-semibold leading-tight">${escape(k.value)}</div>
                ${k.delta ? `<div class="text-xs ${sub}"><span aria-hidden="true" class="font-bold">${k.sign === "up" ? "↑" : k.sign === "down" ? "↓" : "→"}</span> ${escape(k.delta)} <span class="opacity-75">${escape(k.ref || "")}</span></div>` : ""}
            </div>`,
      )
      .join("") +
    "</div>";
}

function cellCount(v: unknown): number | null {
  if (typeof v === "number") return v;
  if (typeof v !== "string") return null;
  const s = v.replace(/[\s  €%$£]/g, "").replace(",", ".");
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
}

/** Escaped HTML table, sortable by column (numeric recognised). */
export function renderTable(host: HTMLElement, table: Table, title?: string): void {
  const dark = isDark();
  const cols = table.columns || [];
  const rows = (table.rows || []).slice();
  const numeric = cols.map(
    (_, i) => rows.length > 0 && rows.every((r) => r[i] === null || r[i] === "" || cellCount(r[i]) !== null),
  );
  let sortColumn = -1;
  let direction = 1;
  const th = dark ? "bg-slate-700 text-slate-100" : "bg-slate-100 text-slate-700";
  const bd = dark ? "border-slate-700" : "border-slate-200";
  function draw(): void {
    const body = rows
      .map(
        (r) =>
          "<tr>" +
          r
            .map(
              (v, i) =>
                `<td class="px-2 py-1 border-b ${bd} whitespace-nowrap ${numeric[i] ? "text-right tabular-nums" : ""}">${numeric[i] && typeof v === "number" ? escape(fmt(v)) : escape(v)}</td>`,
            )
            .join("") +
          "</tr>",
      )
      .join("");
    host.style.height = "";
    host.innerHTML =
      (title ? `<div class="text-sm font-semibold mb-2">${escape(title)}</div>` : "") +
      `<div class="overflow-auto" style="max-height:360px"><table class="w-full text-xs border-collapse"><thead><tr>` +
      cols
        .map(
          (c, i) =>
            `<th data-i="${i}" class="sticky top-0 ${th} px-2 py-1 font-semibold ${numeric[i] ? "text-right" : "text-left"}" aria-sort="${sortColumn === i ? (direction > 0 ? "ascending" : "descending") : "none"}"><button type="button" class="font-semibold">${escape(c)}${sortColumn === i ? `<span aria-hidden="true">${direction > 0 ? " ↑" : " ↓"}</span>` : ""}</button></th>`,
        )
        .join("") +
      `</tr></thead><tbody>${body}</tbody></table></div>` +
      (table.truncated
        ? `<div class="text-[10px] opacity-60 mt-1">${t("chat:charts.first_rows", { count: 500 })}</div>`
        : "");
    host.querySelectorAll<HTMLElement>("th").forEach((h) =>
      h.addEventListener("click", () => {
        const i = Number(h.dataset.i);
        direction = sortColumn === i ? -direction : 1;
        sortColumn = i;
        rows.sort((a, b) => {
          const x = numeric[i] ? (cellCount(a[i]) ?? 0) : String(a[i] || "");
          const y = numeric[i] ? (cellCount(b[i]) ?? 0) : String(b[i] || "");
          return (x > y ? 1 : x < y ? -1 : 0) * direction;
        });
        draw();
        host.querySelector<HTMLElement>(`th[data-i="${i}"] button`)?.focus();
      }),
    );
  }
  draw();
}

// Live hosts: released (ECharts instance, observer) when they leave the document.
const live = new Set<Host>();
// Stable size since this delay: while a panel slides, the drawing stretches to its host (style.css, .elpis-graphique), redrawn once arrived.
const REDRAW_MS = 150;
// Hosts out of view: their resize waits until they come into view.
let vue: IntersectionObserver | null = null;
const visible = new WeakSet<Element>();
const pending = new WeakSet<Element>();

function resize(host: Host): void {
  if (vue && !visible.has(host)) {
    pending.add(host);
    return;
  }
  const c = host.__chart;
  if (c && (c.getWidth() !== host.clientWidth || c.getHeight() !== host.clientHeight)) c.resize();
}

function followView(host: Host): void {
  vue ??= new IntersectionObserver((inputs) => {
    for (const x of inputs) {
      if (!x.isIntersecting) {
        visible.delete(x.target);
        continue;
      }
      visible.add(x.target);
      if (pending.delete(x.target)) resize(x.target as Host);
    }
  });
  vue.observe(host);
}

export function render(host: Host, raw: RawOption, opts: RenderOptions = {}): EchartsChart | null {
  saveThemes();
  const el = raw._elpis || {};
  host.__raw = raw;
  host.__opts = opts;
  if (host.__chart) {
    try {
      host.__chart.dispose();
    } catch (err) {
      log.debug("[chat] chart already disposed", err);
    }
    host.__chart = null;
  }
  if (el.render === "kpi") {
    renderKpi(host, raw);
    live.add(host);
    return null;
  }
  if (el.render === "table") {
    renderTable(host, el.table || {}, raw.title?.text);
    live.add(host);
    return null;
  }
  const e = echarts();
  if (!e) throw new Error(t("chat:charts.echarts_unavailable"));
  host.innerHTML = "";
  host.classList.add("elpis-graphique");
  host.style.height = String(opts.height || el.height || HEIGHT[el.kind || ""] || 320) + "px";
  const chart = e.init(host, isDark() ? "elpis-dark" : "elpis-light", {
    renderer: "canvas",
    locale: findLanguage(activeLanguage.value)?.echarts ?? "EN",
  });
  chart.setOption(prepare(raw, opts, tokens(), FORMATS));
  host.__chart = chart;
  live.add(host);
  if (!host.__ro && typeof ResizeObserver !== "undefined") {
    let pending = 0;
    host.__ro = new ResizeObserver(() => {
      clearTimeout(pending);
      pending = window.setTimeout(() => resize(host), REDRAW_MS);
    });
    host.__ro.observe(host);
    if (typeof IntersectionObserver !== "undefined") followView(host);
  }
  return chart;
}

function release(host: Host): void {
  try {
    host.__chart?.dispose();
  } catch (err) {
    log.debug("[chat] chart already disposed", err);
  }
  try {
    host.__ro?.disconnect();
    vue?.unobserve(host);
  } catch (err) {
    log.debug("[chat] chart observer already disconnected", err);
  }
  host.__chart = null;
  host.__ro = null;
  live.delete(host);
}

export function sweep(): void {
  for (const h of Array.from(live)) if (!h.isConnected) release(h);
}

export function disposeAll(): void {
  for (const h of Array.from(live)) release(h);
}

function themeCard(card: HTMLElement): void {
  const dark = isDark();
  card.classList.toggle("bg-white", !dark);
  card.classList.toggle("border-slate-200", !dark);
  card.classList.toggle("bg-slate-800", dark);
  card.classList.toggle("border-slate-700", dark);
  card.classList.toggle("text-slate-100", dark);
}

function rethemeAll(): void {
  for (const h of Array.from(live)) {
    if (!h.isConnected) {
      release(h);
      continue;
    }
    if (h.__raw) render(h, h.__raw, h.__opts);
  }
  document.querySelectorAll<HTMLElement>(".chart-render").forEach(themeCard);
}

/** Switches bars / line / area with a transition, on a copy of the option; a trend (`silent`) keeps its dashed line. */
export function morph(host: Host, type: string): void {
  if (!host.__raw) return;
  const raw = JSON.parse(JSON.stringify(host.__raw)) as RawOption;
  for (const s of raw.series || []) {
    if (!["bar", "line"].includes(s.type as string) || s.silent === true) continue;
    s.type = type === "area" ? "line" : type;
    if (type === "area") s.areaStyle = s.areaStyle || { opacity: 0.16 };
    else delete s.areaStyle;
    if (s.type === "line") {
      s.showSymbol = (raw.xAxis && raw.xAxis.data ? raw.xAxis.data.length : 99) <= 24;
      s.lineStyle = { width: 2 };
    }
  }
  if (raw.xAxis && raw.xAxis.type === "category") raw.xAxis.boundaryGap = type === "bar";
  if (raw.tooltip) raw.tooltip.axisPointer = { type: type === "bar" ? "shadow" : "line" };
  host.__raw = raw;
  host.__chart?.setOption(prepare(raw, { ...host.__opts, morph: true }, tokens(), FORMATS), {
    notMerge: true,
  });
}

export function png(host: Host, name?: string): void {
  if (!host.__chart) return;
  const url = host.__chart.getDataURL({ type: "png", pixelRatio: 2, backgroundColor: tokens().surface });
  const a = Object.assign(document.createElement("a"), {
    href: url,
    download:
      (String(name || kindLabel(""))
        .replace(/[^a-zA-Z0-9À-ɏ ]/g, "")
        .trim()
        .replace(/\s+/g, "_") || kindLabel("")) + ".png",
  });
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function button(iconClass: string, label: string, title: string): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className =
    "text-[10px] text-slate-400 hover:text-blue-600 flex items-center gap-1 transition-colors font-medium";
  b.innerHTML = `<i class="ph ${iconClass} text-xs"></i>`;
  b.appendChild(document.createTextNode(" " + label));
  b.title = title;
  return b;
}

/** Enlarges a chart in an overlay; Escape or a click outside the frame closes and releases it. */
function zoom(raw: RawOption): void {
  const veil = document.createElement("div");
  veil.style.cssText =
    "position:fixed;inset:0;z-index:9999;background:rgba(15,23,42,0.85);" +
    "display:flex;align-items:center;justify-content:center;padding:24px;";
  const box = document.createElement("div");
  box.className = "rounded-xl p-4 " + (isDark() ? "bg-slate-800 text-slate-100" : "bg-white");
  box.style.cssText = "width:min(1200px,100%);max-height:100%;overflow:auto;";
  const host = document.createElement("div") as Host;
  box.appendChild(host);
  veil.appendChild(box);
  document.body.appendChild(veil);
  render(host, raw, { height: Math.min(window.innerHeight - 120, 720) });
  const close = (): void => {
    release(host);
    veil.remove();
    document.removeEventListener("keydown", key);
  };
  const key = (e: KeyboardEvent): void => {
    if (e.key === "Escape") close();
  };
  veil.addEventListener("click", (e) => {
    if (e.target === veil) close();
  });
  document.addEventListener("keydown", key);
}

/** Replaces `target` (the code block) with the chart card; rendered at the next frame. */
export function mount(target: Element | null, raw: RawOption): HTMLElement {
  const el = raw._elpis || {};
  const kind = el.kind || "";
  const title = raw.title?.text || "";
  const card = document.createElement("div");
  card.className = "chart-render rounded-xl border p-4 mb-4 shadow-sm";
  themeCard(card);
  const header = document.createElement("div");
  header.className = "flex items-center justify-between gap-2 mb-2 flex-wrap";
  const label = document.createElement("span");
  label.className = "text-xs font-bold text-slate-500 uppercase tracking-wide flex items-center gap-1.5";
  label.innerHTML = '<i class="ph ph-chart-bar text-blue-500"></i>';
  label.appendChild(document.createTextNode(" " + kindLabel(kind)));
  header.appendChild(label);
  const tools = document.createElement("div");
  tools.className = "flex items-center gap-3";
  header.appendChild(tools);
  card.appendChild(header);
  const host = document.createElement("div") as Host;
  host.className = "w-full";
  card.appendChild(host);
  const data = document.createElement("div");
  data.className = "hidden mt-3";
  card.appendChild(data);
  if (!el.render) {
    if (["bar", "line", "area"].includes(kind)) {
      for (const [morphKind, ic, l] of [
        ["bar", "ph-chart-bar", t("chat:charts.bar")],
        ["line", "ph-chart-line", t("chat:charts.line")],
        ["area", "ph-chart-line-up", t("chat:charts.area")],
      ] as const) {
        const b = button(ic, l, t("chat:charts.show_as", { kind: l.toLowerCase() }));
        b.onclick = () => morph(host, morphKind);
        tools.appendChild(b);
      }
    }
    const bt = button("ph-table", t("chat:charts.table"), t("chat:charts.data_title"));
    bt.onclick = () => {
      if (!data.classList.toggle("hidden")) renderTable(data, el.table || {}, "");
    };
    tools.appendChild(bt);
    const bp = button("ph-download-simple", "PNG", t("chat:charts.download_png"));
    bp.onclick = () => png(host, title || kindLabel(kind));
    tools.appendChild(bp);
    const bz = button("ph-arrows-out", t("chat:render.enlarge"), t("chat:render.enlarge"));
    bz.onclick = () => zoom(host.__raw || raw);
    tools.appendChild(bz);
  }
  if (target && target.parentNode) target.parentNode.replaceChild(card, target);
  requestAnimationFrame(() => {
    if (!host.isConnected) return;
    try {
      render(host, raw, {});
    } catch (e) {
      host.textContent = t("chat:charts.not_rendered_error", {
        message: e instanceof Error && e.message ? e.message : String(e),
      });
      host.className = "text-xs text-amber-700 p-3";
    }
  });
  return card;
}

/** The API published under `window.ElpisCharts`, read by the enrichment pass. */
export const ElpisCharts = Object.freeze({
  mount,
  render,
  sweep,
  disposeAll,
  rethemeAll,
  morph,
  png,
  renderTable,
  fmt,
  isDark,
  TOKENS,
});
