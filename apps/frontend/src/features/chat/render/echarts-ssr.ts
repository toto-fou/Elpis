// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/render/echarts-ssr.ts — entry of the CommonJS bundle `apps/frontend/dist/echarts-ssr.cjs`: SVG render of a chart without DOM, for the docx/pptx tools. */
import { DEFAULT_INSTANCE_LANGUAGE, formatsFor } from "@elpis/i18n";
import * as echarts from "echarts";

import en from "../../../../../../packages/i18n/locales/en/chat.json";
import fr from "../../../../../../packages/i18n/locales/fr/chat.json";
import { HEIGHT, TOKENS, prepare, themeObject } from "./chart-option";
import type { ChartFormats, RawOption } from "./chart-option";

export interface RenderTask {
  option?: RawOption;
  width?: number;
  height?: number;
}

export type RenderResult = { svg: string } | { error: string };

// Unquoted font: the server SVG does not escape them in the style attribute (XML refused by LibreOffice).
const FONT = "Segoe UI, Liberation Sans, DejaVu Sans, Arial, sans-serif";

/** The server draws in the instance's default language (the bundle carries no interface session). */
const PERCENT: Readonly<Record<string, string>> = { en: en.charts.percent, fr: fr.charts.percent };
const FORMATS: ChartFormats = {
  ...formatsFor(DEFAULT_INSTANCE_LANGUAGE),
  percent: (value) =>
    (PERCENT[DEFAULT_INSTANCE_LANGUAGE] ?? PERCENT["en"] ?? "{{value}}").replace("{{value}}", value),
};

(globalThis as { echarts?: unknown }).echarts = echarts;
const theme = themeObject(TOKENS.light);
theme["textStyle"] = Object.assign({}, theme["textStyle"], { fontFamily: FONT });
echarts.registerTheme("elpis-light", theme);

export function renderOne(job: RenderTask): RenderResult {
  const raw: RawOption = job.option || {};
  const kind = raw._elpis?.kind ?? "";
  const width = job.width || 640;
  const height = job.height || Math.round((width * (HEIGHT[kind] || 360)) / 640);
  const chart = echarts.init(null, "elpis-light", { renderer: "svg", ssr: true, width, height });
  try {
    const o = prepare(raw, {}, TOKENS.light, FORMATS);
    o["animation"] = false;
    delete o["dataZoom"];
    delete o["toolbox"];
    o["backgroundColor"] = TOKENS.light.surface;
    chart.setOption(o);
    return { svg: chart.renderToSVGString() };
  } catch (e) {
    return { error: String((e instanceof Error && e.message) || e) };
  } finally {
    chart.dispose();
  }
}
