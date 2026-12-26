// SPDX-License-Identifier: MIT
/** packages/office/src/charts/native/plots.ts — the series of a chart in each form Office draws: bars, lines, areas, slices, a radar, points. */
import { readableOn } from "../../design/color";
import type { Hex } from "../../design/color";
import { NO_LINE, paint, stroke } from "../../design/paint";
import type { Theme } from "../../design/theme";
import { x } from "../../ooxml/xml";
import type { XmlChild, XmlElement } from "../../ooxml/xml";
import { extentOf, formatCode, shareStyle } from "../../text/number";
import type { Chart, ChartSeries } from "../chart";
import { pitchOf } from "./axes";
import { dataColor } from "./colors";
import {
  c,
  cached,
  isData,
  isOverlay,
  labelAt,
  labelContent,
  noLabelAt,
  shape,
  writtenLabels,
} from "./common";
import type { ChartLook, DrawnSeries, Drawing, Label } from "./common";

/** Parts of a whole under this share are too thin for a label. */
const THIN = 0.055;
/** Side by side, the labels of parts under this share are over one another. */
const THINNEST = 0.025;

/** Height of the label of a bar, as a part of the highest one. */
const CROSSED = 0.12;

/** The series of one form on the two axes: `before` and `after` are the settings around them. */
function plot(
  { series }: Drawing,
  name: string,
  wanted: (series: ChartSeries) => boolean,
  write: (series: DrawnSeries) => XmlChild[],
  { before, after }: { before?: XmlChild; after?: XmlChild } = {},
): XmlElement {
  return x(`c:${name}`, null, [
    before,
    c("varyColors", false),
    series.filter(wanted).map((one) => x("c:ser", null, write(one))),
    after,
    c("axId", 1),
    c("axId", 2),
  ]);
}

/** What a series starts with; `twin` numbers the second drawing of the same series. */
function heading(
  { series }: Drawing,
  { rank, name, cells }: DrawnSeries,
  properties: XmlElement,
  twin = false,
): XmlChild[] {
  const number = rank + (twin ? series.length : 0);
  return [c("idx", number), c("order", number), cached("tx", cells?.name, [name]), properties];
}

/** Categories and values of a series. */
const dataOf = ({ chart, source, code }: Drawing, { cells, values }: DrawnSeries): XmlChild[] => [
  cached("cat", source.categories, source.days?.values ?? chart.categories, source.days?.code),
  cached("val", cells?.values, values, chart.days ? "General" : code),
];

const grouping = ({ stack }: Chart, plain: string): XmlElement =>
  c("grouping", stack === "percent" ? "percentStacked" : (stack ?? plain));

const trendLine = ({ trend }: ChartSeries, theme: Theme): XmlElement | null =>
  trend
    ? x(
        "c:trendline",
        null,
        shape(stroke(theme, theme.inkSoft, 1.25, "sysDash")),
        c("trendlineType", "linear"),
        c("dispRSqr", false),
        c("dispEq", false),
      )
    : null;

const dot = (theme: Theme, color: Hex, size: number, opacity = 100): XmlElement =>
  x(
    "c:marker",
    null,
    c("symbol", "circle"),
    c("size", Math.round(size)),
    shape(paint(theme, color, opacity), x("a:ln", { w: 9525 }, paint(theme, theme.background))),
  );
const noDot = (): XmlElement => x("c:marker", null, c("symbol", "none"));

/** The colour of a label that reads on this one. */
const labelOn = (color: Hex, { dark, background, ink }: Theme): Hex =>
  readableOn(color, dark ? background : ink);

/** The labels left out of a series of a stack: those of the segments too thin for one. */
export function thinLabels(
  { series, categories, stack }: Pick<Chart, "series" | "categories" | "stack">,
  values: readonly (number | null)[],
): XmlElement[] {
  // What a segment is compared to: the sum of its category, or the largest of these sums.
  const data = series.filter(isData);
  const totals = categories.map((_, i) => data.reduce((sum, s) => sum + Math.abs(s.values[i] ?? 0), 0));
  const largest = stack === "percent" ? null : extentOf(totals)[1];
  return values.flatMap((value, i) =>
    Math.abs(value ?? 0) < THIN * 1.4 * (largest ?? totals[i] ?? 1) ? [noLabelAt(i)] : [],
  );
}

/** Labels of a bar series: beside plain bars, inside the segments of a stack that are thick enough. */
function barLabels(drawing: Drawing, series: DrawnSeries): XmlElement | null {
  const { chart, look, labelled } = drawing;
  if (series.role === "hidden") return series.texts ? writtenLabels(drawing, series.texts, "inBase") : null;
  if (!labelled || series.role) return null;
  if (!chart.stack) {
    // A label the target line would cross goes inside its bar.
    const levels = chart.series.filter((s) => s.role === "reference").map(({ values }) => values[0] ?? 0);
    const line = extentOf([...levels, ...chart.series.flatMap((s) => s.values)])[1] * CROSSED;
    const isCrossed = (value: number): boolean =>
      value > line * 1.5 && levels.some((level) => level >= value && level < value + line);
    const inside: Label = { show: "value", position: "inEnd", color: labelOn(series.color, look.theme) };
    return x(
      "c:dLbls",
      null,
      series.values.map((value, i) =>
        value !== null && isCrossed(value) ? labelAt(i, labelContent(drawing, inside)) : null,
      ),
      labelContent(drawing, { show: "value", position: "outEnd" }),
    );
  }
  const color = labelOn(series.color, look.theme);
  return x(
    "c:dLbls",
    null,
    thinLabels(chart, series.values),
    labelContent(drawing, { show: "value", position: "ctr", color }),
  );
}

/** Space between the bars, in hundredths of a bar: bars never get wider than a hand of text. */
function gapOf(chart: Chart, look: ChartLook): number {
  if (chart.dense) return 6;
  const side = chart.stack ? 1 : Math.max(1, chart.series.filter(isData).length);
  const widest = look.size * (chart.kind === "bar" ? 2.4 : chart.stack ? 7 : side === 1 ? 5.5 : 4);
  return Math.round(
    Math.min(400, Math.max(chart.kind === "bar" ? 45 : 55, (pitchOf(chart, look) / widest - side) * 100)),
  );
}

export function bars(drawing: Drawing): XmlElement {
  const { chart, look } = drawing;
  const { theme } = look;
  const lookOf = (series: DrawnSeries): XmlElement => {
    // Clear, not absent: a viewer that ignores both still paints it as the background.
    if (series.role === "hidden") return shape(paint(theme, theme.background, 0), NO_LINE);
    const isCut = chart.stack && isData(series) && !chart.days;
    return shape(paint(theme, series.color), isCut ? stroke(theme, theme.background, 0.75) : NO_LINE);
  };
  const greyed = (rank: number): XmlElement =>
    x(
      "c:dPt",
      null,
      c("idx", rank),
      c("invertIfNegative", false),
      c("bubble3D", false),
      shape(paint(theme, theme.quiet), NO_LINE),
    );
  return plot(
    drawing,
    "barChart",
    (series) => !isOverlay(series),
    (series) => [
      heading(drawing, series, lookOf(series)),
      c("invertIfNegative", false),
      series.highlighted && series.values.map((_, i) => (series.highlighted?.has(i) ? null : greyed(i))),
      barLabels(drawing, series),
      trendLine(series, theme),
      dataOf(drawing, series),
    ],
    {
      before: [c("barDir", chart.kind === "bar" ? "bar" : "col"), grouping(chart, "clustered")],
      after: [c("gapWidth", gapOf(chart, look)), c("overlap", chart.stack ? 100 : chart.dense ? 0 : -6)],
    },
  );
}

/** Last point of a series that has a value. */
const lastOf = (values: readonly (number | null)[]): number => values.findLastIndex((v) => v !== null);

/** Ranks of the series whose last label would not touch another's. */
function endLabels({ chart, series, look }: Drawing): ReadonlySet<number> {
  if (chart.kind !== "line" && chart.kind !== "area") return new Set();
  const ends = series.filter(isData).flatMap(({ rank, values }) => {
    const value = values[lastOf(values)];
    return typeof value === "number" ? [{ rank, value }] : [];
  });
  if (ends.length > 4) return new Set();
  const [lowest, highest] = extentOf(series.flatMap((s) => s.values));
  const least = (look.size * 1.35 * (highest - lowest || 1)) / (look.height * 0.6);
  const alone = ends.filter((a) =>
    ends.every((b) => a.rank === b.rank || Math.abs(a.value - b.value) > least),
  );
  return new Set(alone.map((end) => end.rank));
}

export function lines(drawing: Drawing, wanted: (series: ChartSeries) => boolean): XmlElement {
  const { chart, look, labelled } = drawing;
  const { theme, size } = look;
  const ends = endLabels(drawing);
  const isDotted = chart.categories.length <= 12 && chart.kind === "line";
  const line = ({ role, color }: DrawnSeries): XmlElement => {
    if (role === "labels") return NO_LINE;
    return role === "reference"
      ? stroke(theme, color, 1.25, "dash")
      : stroke(theme, color, size >= 12 ? 2.75 : 2);
  };
  const labelsOf = (series: DrawnSeries): XmlElement | null => {
    if (series.texts) return writtenLabels(drawing, series.texts, "t", series.role === "labels");
    if (!isData(series)) return null;
    if (labelled) return x("c:dLbls", null, labelContent(drawing, { show: "value", position: "t" }));
    if (!ends.has(series.rank)) return null;
    const end = labelContent(drawing, { show: "value", bold: true, position: "t" });
    return x(
      "c:dLbls",
      null,
      labelAt(lastOf(series.values), end),
      labelContent(drawing, { show: "nothing" }),
    );
  };
  return plot(
    drawing,
    "lineChart",
    wanted,
    (series) => {
      const last = lastOf(series.values);
      const isPlain = isData(series);
      return [
        heading(drawing, series, shape(line(series)), chart.kind === "area" && !chart.stack),
        isPlain && isDotted ? dot(theme, series.color, size * 0.6) : noDot(),
        isPlain && !isDotted && last >= 0
          ? x("c:dPt", null, c("idx", last), dot(theme, series.color, size * 0.7), c("bubble3D", false))
          : null,
        labelsOf(series),
        trendLine(series, theme),
        dataOf(drawing, series),
        c("smooth", isPlain && chart.smooth === true),
      ];
    },
    { before: c("grouping", "standard"), after: c("marker", true) },
  );
}

export function areas(drawing: Drawing): XmlElement {
  const { chart, look } = drawing;
  const { theme } = look;
  const lookOf = ({ color }: DrawnSeries): XmlElement =>
    chart.stack
      ? shape(paint(theme, color), stroke(theme, theme.background, 0.75))
      : shape(paint(theme, color, 16), NO_LINE);
  return plot(
    drawing,
    "areaChart",
    isData,
    (series) => [heading(drawing, series, lookOf(series)), dataOf(drawing, series)],
    { before: grouping(chart, "standard") },
  );
}

/** The parts of a whole, as a pie or as a ring. */
export function slices(drawing: Drawing): XmlElement {
  const { chart, look, series } = drawing;
  const { theme, language } = look;
  const isRing = chart.kind === "doughnut";
  const format = formatCode(shareStyle([], language), language);
  const edge = stroke(theme, theme.background, 1.5);
  const slice = (rank: number): XmlElement =>
    x("c:dPt", null, c("idx", rank), c("bubble3D", false), shape(paint(theme, dataColor(theme, rank)), edge));
  const label = (share: number, rank: number, shares: readonly number[]): XmlElement => {
    const isCrowded = share < THINNEST && [rank - 1, rank + 1].some((at) => (shares[at] ?? 1) < THIN);
    if ((share < THIN && isRing) || isCrowded) return noLabelAt(rank);
    const inside: Label = {
      show: "percent",
      bold: true,
      color: labelOn(dataColor(theme, rank), theme),
      ...(isRing ? {} : { position: "ctr" }),
    };
    const beside: Label = { show: "percent", position: "outEnd" };
    return labelAt(rank, labelContent(drawing, share < THIN ? beside : inside, format));
  };
  const write = (one: DrawnSeries): XmlElement => {
    const values = one.values.map((v) => Math.abs(v ?? 0));
    const total = values.reduce((a, b) => a + b, 0) || 1;
    return x("c:ser", null, [
      heading(drawing, one, shape(edge)),
      values.map((_, i) => slice(i)),
      x("c:dLbls", null, [
        values.map((v) => v / total).map(label),
        labelContent(drawing, { show: "percent" }, format),
        c("showLeaderLines", false),
      ]),
      dataOf(drawing, one),
    ]);
  };
  return x(isRing ? "c:doughnutChart" : "c:pieChart", null, [
    c("varyColors", true),
    series.slice(0, 1).map(write),
    c("firstSliceAng", 0),
    isRing ? c("holeSize", 58) : null,
  ]);
}

export function radar(drawing: Drawing): XmlElement {
  const { theme, size } = drawing.look;
  return plot(
    drawing,
    "radarChart",
    () => true,
    (series) => [
      heading(drawing, series, shape(stroke(theme, series.color, 2))),
      dot(theme, series.color, size * 0.5),
      dataOf(drawing, series),
    ],
    { before: c("radarStyle", "marker") },
  );
}

/** A cloud of points or of bubbles, then the lines drawn across it. */
export function points(drawing: Drawing): XmlElement[] {
  const { chart, look, code } = drawing;
  const { theme } = look;
  const place = ({ cells, xs = [], values }: DrawnSeries): XmlChild[] => [
    cached("xVal", cells?.xs, xs, "General"),
    cached("yVal", cells?.values, values, code),
  ];
  const style = { before: c("scatterStyle", "lineMarker") };
  const cloud =
    chart.kind === "bubble"
      ? plot(
          drawing,
          "bubbleChart",
          isData,
          (series) => [
            heading(
              drawing,
              series,
              shape(paint(theme, series.color, 62), stroke(theme, theme.background, 1)),
            ),
            c("invertIfNegative", false),
            trendLine(series, theme),
            place(series),
            cached("bubbleSize", series.cells?.sizes, series.sizes ?? [], "General"),
            c("bubble3D", false),
          ],
          { after: [c("bubbleScale", 55), c("showNegBubbles", false), c("sizeRepresents", "area")] },
        )
      : plot(
          drawing,
          "scatterChart",
          isData,
          (series) => [
            heading(drawing, series, shape(NO_LINE)),
            dot(theme, series.color, look.size * 0.8, 80),
            trendLine(series, theme),
            place(series),
            c("smooth", false),
          ],
          style,
        );
  if (!chart.series.some(isOverlay)) return [cloud];
  const across = plot(
    drawing,
    "scatterChart",
    isOverlay,
    (series) => [
      heading(drawing, series, shape(stroke(theme, theme.inkSoft, 1.25, "dash"))),
      noDot(),
      series.texts ? writtenLabels(drawing, series.texts, "t") : null,
      place(series),
      c("smooth", false),
    ],
    style,
  );
  return [cloud, across];
}
