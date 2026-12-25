// SPDX-License-Identifier: MIT
/** packages/office/src/slides/drawing/text.ts — paragraphs of a shape: how high they stand in a width, and how DrawingML writes them. */
import type { Insets } from "../../design/box";
import type { Hex } from "../../design/color";
import { emu, paint } from "../../design/paint";
import type { Theme } from "../../design/theme";
import { x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import type { Run } from "../../text/inline";
import type { Language } from "../../text/language";
import { LINE_HEIGHT, wrapText } from "../../text/measure";

/** What a paragraph says and how; what is absent comes from the placeholder. */
export interface Paragraph {
  runs: readonly Run[];
  size?: number;
  color?: Hex;
  bold?: boolean;
  italic?: boolean;
  /** In the font of the titles. */
  heading?: boolean;
  align?: "ctr" | "r";
  level?: number;
  bullet?: "dot" | "number" | "none";
  /** Number of the first point of its list, when that is not 1. */
  from?: number;
  /** Space above, in points. */
  before?: number;
  /** Indent of the text after its bullet, in points. */
  indent?: number;
}

export interface TextWriter {
  theme: Theme;
  language: Language;
  /** Relationship of an address the slide links to. */
  link: (address: string) => string;
}

const plainOf = (runs: readonly Run[]): string => runs.map((run) => run.text).join("");

/** Height of paragraphs in a width, in points; `size` is that of a paragraph which has none. */
export function heightOf(paragraphs: readonly Paragraph[], width: number, theme: Theme, size = 18): number {
  let height = 0;
  for (const [i, p] of paragraphs.entries()) {
    const face = {
      size: p.size ?? size,
      bold: p.bold ?? p.runs.some((run) => run.bold),
      font: p.heading ? theme.headingFont : theme.bodyFont,
    };
    const lines = wrapText(plainOf(p.runs), Math.max(1, width - (p.indent ?? 0)), face).length;
    height += lines * face.size * LINE_HEIGHT + (i > 0 ? (p.before ?? 0) : 0);
  }
  return height;
}

/** The marks of a run that are attributes of its look. */
export const marksOf = ({ underline, strike, raised }: Run): Record<string, string | number> => ({
  ...(underline ? { u: "sng" } : {}),
  ...(strike ? { strike: "sngStrike" } : {}),
  ...(raised ? { baseline: raised === "super" ? 30_000 : -25_000 } : {}),
});

/** The typeface of the signs most ones lack. */
export const SYMBOLS = "Segoe UI Symbol";

/** The typeface a run needs of its own, else the one of its paragraph, and what it links to. */
export const faceOf = (
  { code, symbol, highlight, link: address }: Run,
  { theme, link }: TextWriter,
  typeface = "",
): XmlElement[] => [
  ...(highlight ? [x("a:highlight", null, x("a:srgbClr", { val: "FFFF00" }))] : []),
  ...(code
    ? [x("a:latin", { typeface: theme.monoFont })]
    : symbol
      ? ["a:latin", "a:ea", "a:sym"].map((name) => x(name, { typeface: SYMBOLS }))
      : typeface
        ? [x("a:latin", { typeface })]
        : []),
  ...(address ? [x("a:hlinkClick", { "r:id": link(address) })] : []),
];

/** The mark before a point, in the colour of the design. */
export const bulletMark = (theme: Theme, mark: XmlElement, typeface = "Arial"): XmlElement[] => [
  x("a:buClr", null, paint(theme, theme.accentInk).children),
  x("a:buFont", { typeface }),
  mark,
];

/** The size of a text, in hundredths of a point; none when the place says it. */
const sizeOf = ({ size }: Paragraph): number | null => (size === undefined ? null : Math.round(size * 100));

/** A run in its look (`a:rPr`), with a break between its lines. */
export const brokenRun = (text: string, look: XmlElement): XmlElement[] =>
  text
    .split("\n")
    .flatMap((line, i) => [
      ...(i > 0 ? [x("a:br", null, look)] : []),
      ...(line ? [x("a:r", null, look, x("a:t", null, line))] : []),
    ]);

function runElement(run: Run, p: Paragraph, writer: TextWriter): XmlElement[] {
  const { theme, language } = writer;
  const properties = {
    lang: language,
    sz: sizeOf(p),
    b: run.bold || p.bold ? 1 : p.bold === false ? 0 : null,
    i: run.italic || p.italic ? 1 : null,
    ...marksOf(run),
    dirty: 0,
  };
  const typeface = p.heading === undefined ? "" : p.heading ? "+mj-lt" : "+mn-lt";
  const look = [p.color ? paint(theme, p.color) : null, faceOf(run, writer, typeface)];
  return brokenRun(run.text, x("a:rPr", properties, look));
}

/** Room of the bullet of a point, and of each level under it, in points. */
const BULLET = 18;
const STEP = 19;
/** Where the text of a level starts in a box of its own. */
export const indentAt = (level = 0): number => BULLET + level * STEP;

/** One paragraph as DrawingML; empty runs keep its size for the text typed later. */
function paragraphElement(p: Paragraph, writer: TextWriter): XmlElement {
  const { theme, language } = writer;
  const { bullet, from = 1 } = p;
  const indent = bullet === "none" ? 0 : p.indent;
  // The bullet of a sub-point stands in too.
  const hang = indent && p.level ? BULLET : indent;
  const number = { type: "arabicPlain", startAt: from > 1 ? from : null };
  return x("a:p", null, [
    x(
      "a:pPr",
      {
        marL: indent === undefined ? null : emu(indent),
        indent: hang === undefined ? null : -emu(hang),
        algn: p.align ?? null,
        lvl: p.level ? p.level : null,
      },
      p.before === undefined ? null : x("a:spcBef", null, x("a:spcPts", { val: Math.round(p.before * 100) })),
      bullet === "none" ? x("a:buNone") : null,
      bullet === "number" ? bulletMark(theme, x("a:buAutoNum", number), "+mj-lt") : null,
      bullet === "dot" ? bulletMark(theme, x("a:buChar", { char: "•" })) : null,
    ),
    p.runs.flatMap((run) => runElement(run, p, writer)),
    x("a:endParaRPr", {
      lang: language,
      sz: sizeOf(p),
      dirty: 0,
    }),
  ]);
}

export interface BodyLook {
  anchor?: "t" | "ctr" | "b";
  insets?: Insets;
  /** False: the text stays on its line, whatever the width of the shape. */
  wrap?: boolean;
}

/** The text of a shape: it shrinks when someone adds to it. */
export function textBody(
  name: "p:txBody" | "a:txBody",
  paragraphs: readonly Paragraph[],
  writer: TextWriter,
  { anchor, insets, wrap }: BodyLook = {},
  levels: XmlElement = x("a:lstStyle"),
): XmlElement {
  const [left = 0, top = 0, right = 0, bottom = 0] = insets ?? [];
  const list = paragraphs.length > 0 ? paragraphs : [{ runs: [] }];
  return x(name, null, [
    x(
      "a:bodyPr",
      insets
        ? {
            wrap: wrap === false ? "none" : "square",
            lIns: emu(left),
            tIns: emu(top),
            rIns: emu(right),
            bIns: emu(bottom),
            anchor: anchor ?? null,
          }
        : { anchor: anchor ?? null },
      name === "p:txBody" ? x("a:normAutofit") : null,
    ),
    levels,
    list.map((p) => paragraphElement(p, writer)),
  ]);
}
