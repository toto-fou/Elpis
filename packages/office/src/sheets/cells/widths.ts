// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/cells/widths.ts — the width of the columns, in characters as the file counts it: what a cell displays, the room it takes, a column set to it. */
import { childElements, ensure, x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { textWidth } from "../../text/measure";
import { SHEET_ORDER } from "../order";
import { writeByCode } from "../formulas/number-code";
import { CellError } from "../formulas/values";
import type { Scalar } from "../formulas/values";
import type { SheetCells } from "./cells";

/** Pixels in a point. */
export const PIXELS = 96 / 72;
/** Room of the button that filters a column, in points. */
export const BUTTON = 14;
/** Rows measured to choose a width. */
export const SAMPLE = 400;
const LEAST = 9;
const MOST = 52;

/** Pixels of a column so many characters wide, and back. */
export const pixelsOf = (characters: number): number => Math.trunc(characters * 7 + 5);
export const charactersOf = (pixels: number): number => Number(((pixels - 5) / 7).toFixed(2));

/** Width of a column whose texts take so many points, neither too narrow nor too wide to be read. */
export const widthFor = (points: number, least = 0): number =>
  Number(Math.max(least, Math.min(MOST, Math.max(LEAST, (points * PIXELS + 11) / 7))).toFixed(2));

/** What a cell displays. */
export function displayed(value: Scalar | undefined, code: string): string {
  if (value instanceof CellError) return value.code;
  if (typeof value !== "number") return String(value ?? "");
  if (code === "" || code === "General") return String(Number(value.toPrecision(10)));
  return writeByCode(value, code.replace(/^\[\$[^\]]*\]/u, ""));
}

/** The width that shows what a column holds; `header` is the row whose cells have a button. */
export function fittedWidth(cells: SheetCells, column: number, header: number | null): number {
  const { styles } = cells.book;
  const needs = cells
    .rowNumbers()
    .slice(0, SAMPLE)
    .flatMap((row) => {
      // What is under a merged cell is not seen.
      if (cells.shown(row, column) === null) return [];
      const style = cells.styleOf(row, column);
      const text = displayed(cells.value(row, column), styles.codeOf(style));
      const face = styles.faceOf(style);
      return text.split("\n").map((line) => textWidth(line, face) + (row === header ? BUTTON : 0));
    });
  return widthFor(Math.max(0, ...needs));
}

/** Sets the width of a column, in characters. */
export function setWidth(root: XmlElement, column: number, width: number): void {
  const list = ensure(root, "cols", SHEET_ORDER);
  const kept = childElements(list).flatMap((col) => {
    const [min, max] = [Number(col.attributes["min"]), Number(col.attributes["max"])];
    if (column < min || column > max) return [col];
    const part = (from: number, to: number): XmlElement[] =>
      from <= to ? [x("col", { ...col.attributes, min: from, max: to })] : [];
    return [...part(min, column - 1), ...part(column + 1, max)];
  });
  kept.push(x("col", { min: column, max: column, width: Number(width.toFixed(2)), customWidth: 1 }));
  list.children = kept.sort((a, b) => Number(a.attributes["min"]) - Number(b.attributes["min"]));
}
