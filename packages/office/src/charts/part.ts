// SPDX-License-Identifier: MIT
/** packages/office/src/charts/part.ts — a chart written as the native chart of Word, PowerPoint and Excel: direct labels when they fit, an axis when they do not, the colours of the file's theme. */
import { NO_FILL, NO_LINE, paint, stroke } from "../design/paint";
import { x } from "../ooxml/xml";
import type { XmlChild, XmlElement } from "../ooxml/xml";
import { formatCode, numberStyle, shareStyle } from "../text/number";
import { captionOf } from "./chart";
import type { Chart, ChartSeries } from "./chart";
import { categoryAxis, hasRoomForLabels, valueAxis } from "./native/axes";
import { colorsOf } from "./native/colors";
import { c, isData, isOverlay, richText, shape, textBlock } from "./native/common";
import type { ChartLook, ChartSource, Drawing } from "./native/common";
import { areas, bars, lines, points, radar, slices } from "./native/plots";

export type { ChartLook, ChartSource } from "./native/common";

function legend({ chart, series, look }: Drawing): XmlElement | null {
  const isRound = chart.kind === "pie" || chart.kind === "doughnut";
  // A target line says its name on itself, or here.
  const isNamed = (s: ChartSeries): boolean =>
    isData(s) || (s.role === "reference" && s.name !== "" && !s.texts);
  const named = series.filter((s) => isNamed(s) && s.name);
  if (!isRound && (named.length < 2 || series.some((s) => s.role === "labels"))) return null;
  // The series that only serve the drawing, and the areas under the lines that double them, are not named.
  const isDoubled = chart.kind === "area" && !chart.stack;
  const silent = series.filter((s) => !isNamed(s)).map((s) => s.rank + (isDoubled ? series.length : 0));
  const doubled = isDoubled ? series.filter(isData).map((s) => s.rank) : [];
  const unnamed = isRound ? [] : [...silent, ...doubled];
  return x("c:legend", null, [
    c("legendPos", isRound ? "r" : "t"),
    unnamed.map((rank) => x("c:legendEntry", null, c("idx", rank), c("delete", true))),
    c("overlay", false),
    textBlock(look, { size: look.size * (isRound ? 1.05 : 1), color: look.theme.inkSoft }),
  ]);
}

/** The series in the form of the chart, then its axes. */
function plotsOf(drawing: Drawing): XmlChild[] {
  const { chart } = drawing;
  const axes = (): XmlElement[] => [categoryAxis(drawing), valueAxis(drawing)];
  const over = (): XmlElement | null => (chart.series.some(isOverlay) ? lines(drawing, isOverlay) : null);
  switch (chart.kind) {
    case "column":
    case "bar":
      return [bars(drawing), over(), axes()];
    case "line":
      return [lines(drawing, () => true), axes()];
    case "area":
      return [areas(drawing), chart.stack ? over() : lines(drawing, () => true), axes()];
    case "pie":
    case "doughnut":
      return [slices(drawing)];
    case "radar":
      return [radar(drawing), axes()];
    case "scatter":
    case "bubble":
      return [points(drawing), valueAxis(drawing, true), valueAxis(drawing)];
  }
}

/** The chart part of a file. */
export function chartPart(chart: Chart, look: ChartLook, source: ChartSource): XmlElement {
  const { theme, language, size } = look;
  const values = chart.series.filter((s) => !isOverlay(s) && s.role !== "hidden").flatMap((s) => s.values);
  const style = chart.share ? shareStyle(values, language) : numberStyle(values, chart.unit, language);
  const colors = colorsOf(chart, theme);
  const drawing: Drawing = {
    chart,
    look,
    source,
    series: chart.series.map((series, rank) => ({
      ...series,
      rank,
      color: colors[rank] ?? theme.accent,
      cells: source.series[rank],
    })),
    code: formatCode(style, language),
    labelled: hasRoomForLabels(chart, look, style),
  };
  const caption = look.card ? captionOf(chart) : "";
  const title = { size: size * 1.25, color: theme.ink, bold: true };
  return x("c:chartSpace", null, [
    c("date1904", false),
    c("lang", language),
    c("roundedCorners", false),
    x("c:chart", null, [
      caption ? x("c:title", null, richText(look, caption, title), c("overlay", false)) : null,
      c("autoTitleDeleted", !caption),
      x("c:plotArea", null, x("c:layout"), plotsOf(drawing), shape(NO_FILL, NO_LINE)),
      legend(drawing),
      c("plotVisOnly", true),
      c("dispBlanksAs", "gap"),
    ]),
    look.card
      ? shape(paint(theme, theme.background), stroke(theme, theme.rule, 0.75))
      : shape(NO_FILL, NO_LINE),
    textBlock(look, { size, color: theme.inkSoft }),
    source.workbook ? x("c:externalData", { "r:id": source.workbook }, c("autoUpdate", false)) : null,
  ]);
}
