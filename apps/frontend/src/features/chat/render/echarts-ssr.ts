// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/render/echarts-ssr.ts — entry of the CommonJS bundle `apps/frontend/dist/echarts-ssr.cjs`: SVG render of a chart without DOM, for the docx/pptx tools. */
import { formatsIn } from "@elpis/i18n";
import * as echarts from "echarts";
import DE from "echarts/i18n/langDE-obj.js";
import ES from "echarts/i18n/langES-obj.js";
import FR from "echarts/i18n/langFR-obj.js";
import IT from "echarts/i18n/langIT-obj.js";

import { HEIGHT, TOKENS, prepare, themeObject } from "./chart-option";
import type { ChartFormats, RawOption, Tokens } from "./chart-option";

export interface RenderTask {
  option?: RawOption;
  width?: number;
  height?: number;
  /** Colours of the file the chart goes into: it is then drawn bare, without title nor background. */
  tokens?: Tokens;
  /** Language of that file ("de-DE"); English without one. */
  language?: string;
}

export type RenderResult = { svg: string } | { error: string };

// Unquoted font: the server SVG does not escape them in the style attribute (XML then refused by its readers).
const FONT = "Segoe UI, Liberation Sans, DejaVu Sans, Arial, sans-serif";

(globalThis as { echarts?: unknown }).echarts = echarts;
// Month names of a time axis, in the languages the Office engine tells apart; English for the others.
for (const [code, names] of Object.entries({ DE, ES, FR, IT })) echarts.registerLocale(code, names);

/** Numbers, dates and percentages as a language writes them. */
function chartFormats(language: string): ChartFormats {
  const share = new Intl.NumberFormat(language, { style: "percent" }).formatToParts(0);
  return {
    ...formatsIn(language),
    percent: (value) => share.map((part) => (part.type === "integer" ? value : part.value)).join(""),
  };
}

type Bag = Record<string, unknown>;
const bag = (v: unknown): Bag => (v !== null && typeof v === "object" ? (v as Bag) : {});
const list = (v: unknown): Bag[] => (Array.isArray(v) ? v : v ? [v] : []).map(bag);

/** A chart for a document: without what only serves on a screen, and with what a pointer would show there. */
function forPaper(o: Bag, tokens: Tokens, room: number, formats: ChartFormats): void {
  delete o["title"];
  for (const s of list(o["series"])) {
    const label = bag(s["label"]);
    if (s["type"] === "treemap" || s["type"] === "sunburst") {
      // Without a colour of its own, a label takes the one that reads on its area.
      delete label["color"];
      delete bag(s["upperLabel"])["color"];
    }
    if (s["type"] === "treemap") {
      s["breadcrumb"] = { show: false };
      s["levels"] = [{ itemStyle: { gapWidth: 4 } }, { itemStyle: { gapWidth: 2 }, colorAlpha: [0.7, 1] }];
    }
    const levels = list(s["levels"]);
    if (s["type"] === "sunburst" && levels.length === 3)
      s["levels"] = [
        {},
        { r0: "14%", r: "52%", label: { rotate: "tangential" } },
        { r0: "52%", r: "80%", label: { position: "outside", rotate: 0, color: tokens.ink2, distance: 6 } },
      ];
    if (s["type"] === "sankey")
      list(s["data"]).forEach((node, i) => {
        node["itemStyle"] = { color: tokens.palette[i % tokens.palette.length] };
      });
    // The marks of a network settle at once, always at the same place, over the room there is.
    if (s["type"] === "graph")
      s["force"] = {
        initLayout: "circular",
        layoutAnimation: false,
        repulsion: room * 2,
        edgeLength: room / 3,
        gravity: 0.1,
      };
  }
  const parallel = bag(bag(o["parallel"])["parallelAxisDefault"]);
  parallel["axisLine"] = { show: true, lineStyle: { color: tokens.axis } };
  for (const scale of list(o["visualMap"])) {
    const ends = [scale["max"], scale["min"]].filter((v) => typeof v === "number");
    if (ends.length === 2)
      Object.assign(scale, { calculable: false, text: ends.map((v) => formats.number(v)) });
  }
  for (const axis of list(o["xAxis"])) {
    const names = Array.isArray(axis["data"]) ? axis["data"] : [];
    if (names.length > 0 && names.every((n) => /^\d{4}-\d\d-\d\d$/u.test(String(n))))
      axis["axisLabel"] = {
        ...bag(axis["axisLabel"]),
        formatter: (day: string) =>
          formats.date(new Date(`${day}T12:00`), { day: "numeric", month: "short" }),
      };
  }
}
export function renderOne(job: RenderTask): RenderResult {
  const raw: RawOption = job.option || {};
  const kind = raw._elpis?.kind ?? "";
  const width = job.width || 640;
  const height = job.height || Math.round((width * (HEIGHT[kind] || 360)) / 640);
  const tokens = job.tokens ?? TOKENS.light;
  const theme = themeObject(tokens);
  theme["textStyle"] = Object.assign({}, theme["textStyle"], { fontFamily: FONT });
  const language = job.language ?? "en";
  const formats = chartFormats(language);
  const chart = echarts.init(null, theme, {
    locale: language.slice(0, 2).toUpperCase(),
    renderer: "svg",
    ssr: true,
    width,
    height,
  });
  try {
    const o = prepare(raw, {}, tokens, formats);
    o["animation"] = false;
    delete o["dataZoom"];
    delete o["toolbox"];
    if (job.tokens) forPaper(o, tokens, Math.min(width, height), formats);
    o["backgroundColor"] = job.tokens ? "transparent" : tokens.surface;
    chart.setOption(o);
    return { svg: chart.renderToSVGString() };
  } catch (e) {
    return { error: String((e instanceof Error && e.message) || e) };
  } finally {
    chart.dispose();
  }
}
