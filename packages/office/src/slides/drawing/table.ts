// SPDX-License-Identifier: MIT
/** packages/office/src/slides/drawing/table.ts — a table on a slide: the largest text its frame holds, columns as wide as they need, and a table style the user can change in one click. */
import { emu, NO_FILL, NO_LINE, paint } from "../../design/paint";
import type { Theme } from "../../design/theme";
import type { OfficePackage } from "../../ooxml/package";
import { child, childElements, x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { columnWidths } from "../../text/grid";
import type { Grid } from "../../text/grid";
import { inlineRuns, withoutMarks } from "../../text/inline";
import { LINE_HEIGHT, wrapText } from "../../text/measure";
import type { Box } from "../../design/box";
import { evenParts } from "./parts";
import { textBody } from "./text";
import type { TextWriter } from "./text";

const STYLE = "{6E1F2C84-3B5D-4C7A-9F0E-1D2A3B4C5D6E}";
const STYLES_TYPE = "application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml";
const SIZES = [20, 18, 16, 15, 14, 13, 12, 11, 10] as const;
/** Below this size a table goes on the next slide instead. */
const READABLE = 12;

/** Adds the table style of the engine to a deck, once. */
export function tableStyle(file: OfficePackage, main: string, theme: Theme): void {
  const part =
    file.first(main, "tableStyles") ??
    file.set("ppt/tableStyles.xml", x("a:tblStyleLst", { def: STYLE }), STYLES_TYPE);
  file.relate(main, "tableStyles", part);
  if (childElements(file.xml(part)).some((s) => s.attributes["styleId"] === STYLE)) return;
  const side = (name: string, line = NO_LINE): XmlElement => x(`a:${name}`, null, line);
  const rule = (width: number, color: string): XmlElement =>
    x("a:ln", { w: emu(width), cmpd: "sng" }, paint(theme, color));
  const text = (color: string, bold: boolean): XmlElement =>
    x(
      "a:tcTxStyle",
      bold ? { b: "on" } : null,
      x("a:fontRef", { idx: "minor" }),
      paint(theme, color).children,
    );
  const section = (name: string, words: XmlElement, borders: XmlElement[], fill: XmlElement): XmlElement =>
    x(`a:${name}`, null, [words, x("a:tcStyle", null, x("a:tcBdr", null, borders), x("a:fill", null, fill))]);
  const light = theme.dark ? theme.ink : theme.background;
  const edge = rule(1.5, theme.accent);
  file
    .edit(part)
    .children.push(
      x("a:tblStyle", { styleId: STYLE, styleName: "Elpis" }, [
        section(
          "wholeTbl",
          text(theme.ink, false),
          [
            side("left"),
            side("right"),
            side("top"),
            side("bottom", rule(1, theme.quiet)),
            side("insideH", rule(0.75, theme.rule)),
            side("insideV"),
          ],
          NO_FILL,
        ),
        section(
          "lastRow",
          text(theme.ink, true),
          [side("top", edge), side("bottom", edge)],
          paint(theme, theme.accentFaint),
        ),
        section("firstRow", text(light, true), [side("bottom")], paint(theme, theme.accentDeep)),
      ]),
    );
}

/** A table at one size: the width of its columns, the height of its rows, the header first. */
interface Fit {
  size: number;
  widths: number[];
  isTight: boolean;
  heights: number[];
  padding: number;
}

function fitAt(grid: Grid, width: number, size: number, font: string): Fit {
  const padding = size * 0.55;
  const face = { size, font };
  const { widths, isTight } = columnWidths(grid, width, face, padding * 2, grid.shared?.widths);
  const height = (cells: readonly string[], bold: boolean): number => {
    const lines = cells.map(
      (text, i) =>
        wrapText(withoutMarks(text), (widths[i] ?? 1) - padding * 2 + 0.5, { ...face, bold }).length,
    );
    return Math.max(1, ...lines) * size * LINE_HEIGHT + size * 0.7;
  };
  const rows = grid.rows.map((row, i) => height(row, grid.total && i === grid.rows.length - 1));
  return {
    size,
    widths,
    isTight,
    padding,
    heights: grid.headers.length > 0 ? [height(grid.headers, true), ...rows] : rows,
  };
}

const sum = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0);

/** The largest text a table holds in a frame with, else the smallest; `heightOf`: what the frame must hold. */
function fitIn(
  grid: Grid,
  { width, height }: Box,
  font: string,
  sizes: readonly number[] = SIZES,
  heightOf = ({ heights }: Fit): number => sum(heights),
): Fit {
  let fit: Fit | undefined;
  for (const size of grid.shared ? [grid.shared.size] : sizes) {
    fit = fitAt(grid, width, size, font);
    if (!fit.isTight && heightOf(fit) <= height) break;
  }
  if (fit === undefined) throw new Error("no size of text");
  return fit;
}

/** The table cut into parts that each hold in a frame, readable, all of one size and with the same columns; most need one. */
export function tableParts(grid: Grid, box: Box, font: string): Grid[] {
  const { heights } = fitAt(grid, box.width, READABLE, font);
  if (sum(heights) <= box.height) return [grid];
  const head = grid.headers.length > 0 ? 1 : 0;
  const top = head ? (heights[0] ?? 0) : 0;
  const blocks = grid.rows.map((row, i) => ({ row, height: heights[i + head] ?? 0 }));
  const parts = evenParts(blocks, box.height - top);
  // The highest part, its header with it.
  const highest = (fit: Fit): number => {
    let at = head;
    const sums = parts.map(({ length }) => sum(fit.heights.slice(at, (at += length))));
    return Math.max(...sums) + (head ? (fit.heights[0] ?? 0) : 0);
  };
  const sizes = SIZES.filter((size) => size >= READABLE);
  const { size, widths } = fitIn(grid, box, font, sizes, highest);
  return parts.map((part, i) => ({
    ...grid,
    rows: part.map(({ row }) => row),
    total: grid.total && i === parts.length - 1,
    shared: { size, widths },
  }));
}

/** The table drawn in a frame, and the height it takes. */
export function drawTable(grid: Grid, box: Box, writer: TextWriter): { table: XmlElement; height: number } {
  const font = writer.theme.bodyFont;
  const fit = fitIn(grid, box, font);
  const { size, widths, padding } = fit;
  // Rows breathe when there is room, up to a comfortable height.
  const spare = Math.max(0, Math.min((box.height - sum(fit.heights)) / fit.heights.length, size * 0.95));
  const heights = fit.heights.map((h) => h + spare);
  const hasHeader = grid.headers.length > 0;
  const cell = (text: string, column: number, isHead: boolean, bold: boolean): XmlElement => {
    const align = grid.numeric[column] ? ("r" as const) : undefined;
    // A number stays on one line.
    const whole = grid.numeric[column] && !isHead ? text.replaceAll(" ", "\u00a0") : text;
    const runs = inlineRuns(whole).map((run) => (bold ? { ...run, bold: true } : run));
    const margins = { marL: emu(padding), marR: emu(padding), marT: emu(size * 0.2), marB: emu(size * 0.2) };
    return x("a:tc", null, [
      textBody("a:txBody", [{ runs, size, ...(align ? { align } : {}) }], writer),
      x("a:tcPr", { ...margins, anchor: "ctr" }),
    ]);
  };
  const rows = hasHeader ? [grid.headers, ...grid.rows] : grid.rows;
  const table = x("a:tbl", null, [
    x(
      "a:tblPr",
      { firstRow: hasHeader ? 1 : null, lastRow: grid.total ? 1 : null },
      x("a:tableStyleId", null, STYLE),
    ),
    x(
      "a:tblGrid",
      null,
      widths.map((w) => x("a:gridCol", { w: emu(w) })),
    ),
    rows.map((row, r) =>
      x(
        "a:tr",
        { h: emu(heights[r] ?? 0) },
        widths.map((_, i) => {
          const isHead = hasHeader && r === 0;
          return cell(row[i] ?? "", i, isHead, isHead || (grid.total && r === rows.length - 1));
        }),
      ),
    ),
  ]);
  return { table, height: sum(heights) };
}

/** Texts of a table already in a deck, row by row. */
export const tableTexts = (table: XmlElement, text: (cell: XmlElement) => string): string[][] =>
  childElements(table, "a:tr").map((row) =>
    childElements(row, "a:tc").map((cell) => (child(cell, "a:txBody") ? text(cell) : "")),
  );
