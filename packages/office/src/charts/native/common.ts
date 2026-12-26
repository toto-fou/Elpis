// SPDX-License-Identifier: MIT
/** packages/office/src/charts/native/common.ts — what every piece of a native chart is written with: texts, values with their copies, labels, the kinds of series. */
import type { Hex } from "../../design/color";
import { NO_FILL, NO_LINE, paint } from "../../design/paint";
import type { Theme } from "../../design/theme";
import { x } from "../../ooxml/xml";
import type { XmlChild, XmlElement } from "../../ooxml/xml";
import type { Language } from "../../text/language";
import type { Chart, ChartSeries } from "../chart";

export interface ChartLook {
  theme: Theme;
  language: Language;
  /** Size of the text, and of the frame, in points. */
  size: number;
  width: number;
  height: number;
  /** Font of the text, when it is not that of the theme of the file. */
  font?: string;
  /** Stands alone on a sheet: its title inside, a white background and a thin frame. */
  card?: boolean;
}

/** Where the numbers live: a sheet of the workbook, or of the one embedded in the file. */
export interface ChartSource {
  categories: string;
  series: readonly { name: string; values: string; xs?: string; sizes?: string }[];
  /** Relationship of the embedded workbook. */
  workbook?: string;
  /** Days of the categories and their format code, when the cells hold dates. */
  days?: { values: readonly (number | null)[]; code: string };
}

/** A series with its rank, its colour, and where its numbers live. */
export interface DrawnSeries extends ChartSeries {
  rank: number;
  color: Hex;
  cells: ChartSource["series"][number] | undefined;
}

/** Everything the drawing functions share. */
export interface Drawing {
  chart: Chart;
  series: readonly DrawnSeries[];
  look: ChartLook;
  source: ChartSource;
  /** Format code of the values. */
  code: string;
  /** Every value carries its label. */
  labelled: boolean;
}

export const c = (name: string, value: string | number | boolean): XmlElement =>
  x(`c:${name}`, { val: value });

export const shape = (...children: XmlChild[]): XmlElement => x("c:spPr", null, ...children);

export const numberFormat = (code: string): XmlElement =>
  x("c:numFmt", { formatCode: code, sourceLinked: 0 });

export const isData = ({ role = "data" }: ChartSeries): boolean => role === "data";
/** Drawn as a line over the bars, the areas or the points of a combined chart. */
export const isOverlay = ({ role }: ChartSeries): boolean => role === "reference" || role === "labels";

/** How a text of the chart looks. */
interface Style {
  size: number;
  color: Hex;
  bold?: boolean | undefined;
}

const font = ({ theme, font: own }: ChartLook, { size, color, bold = false }: Style, lang?: Language) =>
  [
    { lang, sz: Math.round(size * 100), b: bold },
    [paint(theme, color), x("a:latin", { typeface: own ?? "+mn-lt" })],
  ] as const;

/** The look of the texts of a chart, of an axis or of labels; `turned` says by how much, in sixtieths of a thousandth of a degree. */
export const textBlock = (look: ChartLook, style: Style, turned?: number): XmlElement =>
  x("c:txPr", null, [
    x("a:bodyPr", turned === undefined ? null : { rot: turned, vert: "horz" }),
    x("a:lstStyle"),
    x(
      "a:p",
      null,
      x("a:pPr", null, x("a:defRPr", ...font(look, style))),
      x("a:endParaRPr", { lang: look.language }),
    ),
  ]);

/** A text written in the chart itself. */
export const richText = (look: ChartLook, text: string, style: Style): XmlElement =>
  x(
    "c:tx",
    null,
    x("c:rich", null, [
      x("a:bodyPr", { rot: 0, vert: "horz" }),
      x("a:lstStyle"),
      x("a:p", null, x("a:r", null, x("a:rPr", ...font(look, style, look.language)), x("a:t", null, text))),
    ]),
  );

/** The points a chart keeps of the cells it follows. */
export const cachePoints = (
  values: readonly ({ toString: () => string } | null)[],
): (XmlElement | null)[] => [
  x("c:ptCount", { val: values.length }),
  ...values.map((v, idx) => (v === null ? null : x("c:pt", { idx }, x("c:v", null, String(v))))),
];

/** Cells of the workbook with the copy a viewer shows before it reads them: numbers when they have a format, else texts. */
export function cached(
  name: string,
  cells: string | undefined,
  values: readonly (string | number | null)[],
  format?: string,
): XmlElement {
  const kind = format === undefined ? "str" : "num";
  return x(
    `c:${name}`,
    null,
    x(
      `c:${kind}Ref`,
      null,
      x("c:f", null, cells ?? ""),
      x(`c:${kind}Cache`, null, [
        format === undefined ? null : x("c:formatCode", null, format),
        cachePoints(values),
      ]),
    ),
  );
}

export interface Label {
  show: "value" | "percent" | "nothing";
  color?: Hex;
  bold?: boolean;
  position?: string;
}

/** What a label shows and how, for one point or a whole series. */
export function labelContent({ look, code }: Drawing, label: Label, format = code): XmlChild[] {
  const { theme, size } = look;
  return [
    numberFormat(format),
    shape(NO_FILL, NO_LINE),
    textBlock(look, { size, color: label.color ?? theme.ink, bold: label.bold }),
    label.position ? c("dLblPos", label.position) : null,
    c("showLegendKey", false),
    c("showVal", label.show === "value"),
    c("showCatName", false),
    c("showSerName", false),
    c("showPercent", label.show === "percent"),
    c("showBubbleSize", false),
  ];
}

/** The label of one point. */
export const labelAt = (rank: number, ...content: XmlChild[]): XmlElement =>
  x("c:dLbl", null, c("idx", rank), content);
export const noLabelAt = (rank: number): XmlElement => labelAt(rank, c("delete", true));

/** Labels written as they are, on the points that have one. */
export function writtenLabels(
  drawing: Drawing,
  texts: readonly (string | null)[],
  position: string,
  bold = false,
): XmlElement {
  const { look } = drawing;
  const style = { size: look.size, color: look.theme.ink, bold };
  return x("c:dLbls", null, [
    texts.map((text, i) =>
      text
        ? labelAt(i, richText(look, text, style), labelContent(drawing, { show: "value", bold, position }))
        : null,
    ),
    labelContent(drawing, { show: "nothing" }),
  ]);
}
