// SPDX-License-Identifier: MIT
/** packages/office/src/charts/native/axes.ts — the axes of a chart, and the room its categories have: enough for a label on every value, or an axis to read them on. */
import { NO_LINE, stroke } from "../../design/paint";
import type { Hex } from "../../design/color";
import { x } from "../../ooxml/xml";
import type { XmlChild, XmlElement } from "../../ooxml/xml";
import { textWidth } from "../../text/measure";
import { dayCode, formatCode, numberStyle, shareStyle, writeNumber } from "../../text/number";
import type { NumberStyle } from "../../text/number";
import type { Chart } from "../chart";
import { c, isData, isOverlay, numberFormat, richText, shape, textBlock } from "./common";
import type { ChartLook, Drawing } from "./common";

/** The pitch of a category along its axis, in the width the plot really has. */
export function pitchOf({ kind, categories }: Chart, { width, height, size }: ChartLook): number {
  const along = kind === "bar" ? height - size * 2.5 : width - size * 3;
  return along / Math.max(1, categories.length);
}

/** Whether every value can carry its label, which then replaces the axis. */
export function hasRoomForLabels(chart: Chart, look: ChartLook, style: NumberStyle): boolean {
  const data = chart.series.filter(isData);
  if (chart.days || data.length === 0) return false;
  const { size, language } = look;
  const pitch = pitchOf(chart, look);
  const side = chart.stack ? 1 : data.length;
  if (chart.kind === "bar") return pitch / side >= size * 1.25;
  const widest = data
    .flatMap((s) => s.values)
    .reduce<number>(
      (most, v) => (v === null ? most : Math.max(most, textWidth(writeNumber(v, style, language), { size }))),
      0,
    );
  if (chart.kind === "column")
    return (
      !chart.dense &&
      data.length <= (chart.stack ? 6 : 3) &&
      widest + 3 <= (pitch / side) * (side === 1 ? 0.98 : 0.92)
    );
  return chart.showValues === true && data.length === 1 && widest + 3 <= pitch;
}

interface Axis {
  id: 1 | 2;
  position: "b" | "l" | "t";
  isHidden?: boolean;
  hasGrid: boolean;
  isReversed?: boolean;
  title: string | undefined;
  bounds?: readonly [from: number, to: number] | undefined;
  /** Format code of its labels, where they stand, their colour, and how they are turned. */
  format: string;
  labels: "low" | "nextTo" | "none";
  color: Hex;
  turned?: number | undefined;
  line: XmlElement;
  crosses: "autoZero" | "max";
}

/** Labels aslant, by 45 degrees. */
const SLANT = -2_700_000;

/** An axis, in the order of the schema; `more` is what its kind adds. */
function axisOf(look: ChartLook, name: "catAx" | "valAx", axis: Axis, ...more: XmlChild[]): XmlElement {
  const { theme, size } = look;
  const { id, title, bounds } = axis;
  return x(`c:${name}`, null, [
    c("axId", id),
    x(
      "c:scaling",
      null,
      c("orientation", axis.isReversed ? "maxMin" : "minMax"),
      bounds ? [c("max", bounds[1]), c("min", bounds[0])] : null,
    ),
    c("delete", axis.isHidden === true),
    c("axPos", axis.position),
    axis.hasGrid ? x("c:majorGridlines", null, shape(stroke(theme, theme.rule, 0.5))) : null,
    title
      ? x("c:title", null, richText(look, title, { size, color: theme.muted }), c("overlay", false))
      : null,
    numberFormat(axis.format),
    c("majorTickMark", "none"),
    c("minorTickMark", "none"),
    c("tickLblPos", axis.labels),
    shape(axis.line),
    textBlock(look, { size, color: axis.color }, axis.turned),
    c("crossAx", 3 - id),
    c("crosses", axis.crosses),
    more,
  ]);
}

export function categoryAxis({ chart, look, source }: Drawing): XmlElement {
  const { theme, size } = look;
  const isAcross = chart.kind === "bar";
  const isRound = chart.kind === "radar";
  const widest = chart.categories.reduce(
    (most, t) => Math.max(most, Math.min(textWidth(t, { size }), size * 7)),
    0,
  );
  const pitch = pitchOf(chart, look);
  const needed = isAcross || isRound ? 1 : Math.max(1, Math.ceil((widest + size * 0.6) / pitch));
  // Days follow one another: some are enough. Other names are all written, aslant.
  const isTurned = needed > 1 && !source.days && pitch >= size * 1.3;
  const skip = isTurned ? 1 : needed;
  return axisOf(
    look,
    "catAx",
    {
      id: 1,
      position: isAcross ? "l" : "b",
      isReversed: isAcross,
      hasGrid: isRound,
      title: chart.axes?.x,
      format: source.days?.code ?? "General",
      labels: "low",
      color: theme.inkSoft,
      turned: isRound ? undefined : isTurned ? SLANT : 0,
      line: chart.days ? NO_LINE : stroke(theme, theme.quiet, 0.75),
      crosses: "autoZero",
    },
    c("auto", false),
    c("lblAlgn", "ctr"),
    c("lblOffset", 100),
    skip > 1 ? [c("tickLblSkip", skip), c("tickMarkSkip", skip)] : null,
    c("noMultiLvlLbl", true),
  );
}

/** Days between two graduations: whole weeks, so that about six fit. */
function dayStep([from, to]: readonly [number, number], look: ChartLook): number {
  const room = Math.max(3, Math.floor(look.width / (look.size * 8)));
  return [1, 2, 7, 14, 28, 56, 91, 182].find((step) => (to - from) / step <= room) ?? 364;
}

/** Format code of the numbers of an axis. */
function axisFormat({ stack, share, days, unit, series }: Chart, look: ChartLook, isX: boolean): string {
  const { language } = look;
  if (days) return dayCode(language);
  if (stack === "percent") return formatCode(shareStyle([0, 1], language, true), language);
  const values = isX
    ? series.flatMap((s) => s.xs ?? [])
    : series.filter((s) => !isOverlay(s)).flatMap((s) => s.values);
  const style =
    share && !isX ? shareStyle(values, language, true) : numberStyle(values, isX ? "" : unit, language, true);
  return formatCode(style, language);
}

/** The axis of the values; `isX` is the horizontal one of a cloud. */
export function valueAxis({ chart, look, labelled }: Drawing, isX = false): XmlElement {
  const { theme } = look;
  const { kind, days, axes } = chart;
  const isCloud = kind === "scatter" || kind === "bubble";
  const isBare = chart.series.some((s) => s.role === "labels") || (labelled && kind !== "line");
  const isBetween = !isCloud && (kind !== "area" || chart.series.some(isOverlay));
  return axisOf(
    look,
    "valAx",
    {
      id: isX ? 1 : 2,
      position: days ? "t" : kind === "bar" || isX ? "b" : "l",
      isHidden: isBare,
      hasGrid: !isBare,
      title: isX ? axes?.x : axes?.y,
      bounds: days ?? (chart.stack === "percent" ? [0, 1] : undefined),
      format: axisFormat(chart, look, isX),
      labels: kind === "radar" ? "none" : isCloud ? "low" : "nextTo",
      color: theme.muted,
      line: isX ? stroke(theme, theme.quiet, 0.75) : NO_LINE,
      crosses: kind === "bar" && !days ? "max" : "autoZero",
    },
    c("crossBetween", isBetween ? "between" : "midCat"),
    days ? c("majorUnit", dayStep(days, look)) : null,
  );
}
