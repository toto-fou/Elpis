// SPDX-License-Identifier: MIT
/** packages/office/src/documents/content/table.ts — tables of a document: those that are read, with a style the user can change in one click, and the row of figures a report opens with. */
import { newsOf } from "../../charts/chart";
import type { Tile } from "../../charts/chart";
import type { Hex } from "../../design/color";
import { x } from "../../ooxml/xml";
import type { XmlChild, XmlElement } from "../../ooxml/xml";
import { columnWidths } from "../../text/grid";
import type { Grid } from "../../text/grid";
import { inlineRuns } from "../../text/inline";
import type { Run } from "../../text/inline";
import { fitSize, textWidth } from "../../text/measure";
import type { WordFile } from "../document";
import { bordersElement, marginsElement, measure, shading, twips } from "../design/look";
import type { Borders, Margins, ParagraphLook, TextLook } from "../design/look";
import { calloutStyle, CELL_PADDING, scaledTo, TABLE_SIZE, TABLE_STYLE } from "../design/styles";
import type { CalloutKind } from "../design/styles";
import type { TextWriter } from "./text";

export type Align = "left" | "center" | "right" | null | undefined;

/** A table of at most this many rows is kept on one page. */
const KEPT_ROWS = 12;
/** Sizes of the text of a table: the first at which no word is cut. */
const SIZES = [TABLE_SIZE, 9, 8.5, 8] as const;
/** Figures on one line. */
const TILES = 4;

interface CellLook {
  width: number;
  fill?: Hex | undefined;
  borders?: Borders;
  margins?: Margins;
  anchor?: "top" | "center" | "bottom";
}

export function cellElement(document: WordFile, look: CellLook, content: readonly XmlElement[]): XmlElement {
  const { width, fill, borders, margins, anchor } = look;
  return x("w:tc", null, [
    x("w:tcPr", null, [
      measure("w:tcW", width),
      borders ? bordersElement("w:tcBorders", borders, document.theme) : null,
      fill ? shading(document.theme, fill) : null,
      margins ? marginsElement("w:tcMar", margins) : null,
      anchor ? x("w:vAlign", { "w:val": anchor }) : null,
    ]),
    content,
  ]);
}

/** Nothing around, nothing between: a table that only sets things side by side. */
const BARE: Borders = { top: null, left: null, bottom: null, right: null, insideH: null, insideV: null };

/** What a table says of its style where nothing in it stands apart: neither a header nor a total. */
const PLAIN = x("w:tblLook", { "w:val": "0600", "w:noHBand": 1, "w:noVBand": 1 });

/** A table whose columns keep the widths they are given; `about` is what it says of itself first. */
export const fixedTable = (
  about: XmlChild,
  widths: readonly number[],
  rows: XmlChild,
  look = PLAIN,
): XmlElement =>
  x("w:tbl", null, [
    x("w:tblPr", null, about, x("w:tblLayout", { "w:type": "fixed" }), look),
    x(
      "w:tblGrid",
      null,
      widths.map((width) => x("w:gridCol", { "w:w": twips(width) })),
    ),
    rows,
  ]);

/** Width of a table: all that of the text, or what is left of it inside the point of a list. */
const widthElements = (width: number, left: number): XmlElement[] =>
  left > 0
    ? [measure("w:tblW", width), measure("w:tblInd", left)]
    : [x("w:tblW", { "w:w": 5000, "w:type": "pct" })];

/** A table as wide as the text. `isTight`: some words are cut even at the smallest size. */
export function tableElement(
  grid: Grid,
  writer: TextWriter,
  {
    width,
    left = 0,
    align = [],
    style,
    shares,
    rowHeight,
  }: {
    width: number;
    left?: number;
    align?: readonly Align[];
    style?: string | undefined;
    /** Shares of the width the columns have, when they are asked. */
    shares?: readonly number[] | undefined;
    rowHeight?: number | undefined;
  },
): { table: XmlElement; isTight: boolean } {
  const { document } = writer.words;
  const { theme, styles, isOurs } = document;
  const font = theme.bodyFont;
  const padding = CELL_PADDING[1] * 2 + 1;
  const sizes = SIZES.map((points) => scaledTo(document.size, points));
  const at = (points: number) => columnWidths(grid, width, { size: points, font }, padding, shares);
  const size = sizes.find((points) => !at(points).isTight) ?? sizes.at(-1) ?? 8;
  const { widths, isTight } = at(size);
  const smaller: TextLook = size === sizes[0] ? {} : { size };
  const { headers, rows, numeric, total } = grid;
  const lines = headers.length > 0 ? [headers, ...rows] : rows;
  const isKept = lines.length <= KEPT_ROWS;
  const text = styles.id("TableText");
  // The colour of the texts of another file may win over that of a header: it is written in each word.
  const loud: TextLook = isOurs ? {} : style ? { bold: true } : { bold: true, color: "FFFFFF" };
  const row = (cells: readonly string[], r: number): XmlElement => {
    const isHead = r === 0 && headers.length > 0;
    const isTotal = total && r === lines.length - 1;
    const base: TextLook = { ...smaller, ...(isHead ? loud : isTotal && style ? { bold: true } : {}) };
    return x("w:tr", null, [
      x(
        "w:trPr",
        null,
        x("w:cantSplit"),
        rowHeight && !isHead ? x("w:trHeight", { "w:val": twips(rowHeight), "w:hRule": "atLeast" }) : null,
        isHead ? x("w:tblHeader") : null,
      ),
      widths.map((cellWidth, c) => {
        const look: ParagraphLook = {
          style: text,
          room: cellWidth - padding,
          align: align[c] ?? (numeric[c] ? "right" : undefined),
          ...(isKept && r < lines.length - 1 ? { keepNext: true } : {}),
        };
        // A number stays on one line.
        const value = cells[c] ?? "";
        const whole = numeric[c] && !isHead ? value.replaceAll(" ", "\u00a0") : value;
        const words = writer.paragraph(inlineRuns(whole), look, base);
        return cellElement(document, { width: cellWidth, ...(rowHeight ? { anchor: "center" } : {}) }, [
          words,
        ]);
      }),
    ]);
  };
  const [firstRow, lastRow] = [headers.length > 0 ? 1 : 0, total ? 1 : 0];
  const apart = x("w:tblLook", {
    "w:val": `04${firstRow * 2 + lastRow * 4}0`,
    "w:firstRow": firstRow,
    "w:lastRow": lastRow,
    "w:firstColumn": 0,
    "w:lastColumn": 0,
    "w:noHBand": 1,
    "w:noVBand": 1,
  });
  const about = [x("w:tblStyle", { "w:val": style ?? styles.id(TABLE_STYLE) }), widthElements(width, left)];
  return { table: fixedTable(about, widths, lines.map(row), apart), isTight };
}

/** The key figures of a report, side by side; those beyond four go on a second line. */
export function tilesElement(
  tiles: readonly Tile[],
  writer: TextWriter,
  width: number,
  left = 0,
): XmlElement {
  const { document } = writer.words;
  const { theme, styles } = document;
  const lines = Math.ceil(tiles.length / TILES);
  const count = Math.ceil(tiles.length / lines);
  const each = width / count;
  const room = each - 20;
  const size = fitSize([20, 18, 16, 14, 12, 11], room, (s) =>
    Math.max(...tiles.map((t) => textWidth(t.value, { size: s, bold: true, font: theme.headingFont }))),
  );
  const style = styles.id("TableText");
  const small = scaledTo(document.size, 9);
  const line = (runs: readonly Run[], look: TextLook, last: boolean): XmlElement =>
    writer.paragraph(runs, { style, ...(last ? {} : { keepNext: true }) }, look);
  const tones = { good: theme.positive, bad: theme.negative, neutral: theme.muted } as const;
  const cell = (tile: Tile): XmlElement => {
    const { value, label, change, tone } = tile;
    const texts: [readonly Run[], TextLook][] = [
      [inlineRuns(value), { font: "major", bold: true, size, color: theme.accentInk }],
      [inlineRuns(label), { color: theme.ink }],
      [newsOf(tile), { size: small, color: change ? tones[tone] : theme.muted }],
    ];
    const filled = texts.filter(([runs]) => runs.length > 0);
    return cellElement(
      document,
      {
        width: each,
        fill: theme.surface,
        borders: { left: { color: theme.accent, width: 3 } },
        margins: [6, 9, 6, 5],
        anchor: "center",
      },
      filled.map(([runs, look], i) => line(runs, look, i === filled.length - 1)),
    );
  };
  const rows = Array.from({ length: lines }, (_, r) => {
    const shown = tiles.slice(r * count, (r + 1) * count);
    const missing = Array.from({ length: count - shown.length }, () =>
      cellElement(document, { width: each }, [writer.paragraph([], { style })]),
    );
    return x("w:tr", null, x("w:trPr", null, x("w:cantSplit")), shown.map(cell), missing);
  });
  const borders = bordersElement("w:tblBorders", { ...BARE, insideH: { color: "FFFFFF", width: 6 } }, theme);
  const widths = Array.from({ length: count }, () => each);
  return fixedTable([widthElements(width, left), borders], widths, rows);
}

/** What a reader must not miss: a box that holds blocks of any kind. */
export function calloutElement(
  document: WordFile,
  kind: CalloutKind,
  content: readonly XmlElement[],
  width: number,
  left = 0,
): XmlElement {
  const isKept = content.length <= KEPT_ROWS;
  const style = x("w:tblStyle", { "w:val": document.styles.id(calloutStyle(kind)) });
  const row = x("w:tr", null, [
    isKept ? x("w:trPr", null, x("w:cantSplit")) : null,
    cellElement(document, { width }, content),
  ]);
  return fixedTable([style, widthElements(width, left)], [width], row);
}
