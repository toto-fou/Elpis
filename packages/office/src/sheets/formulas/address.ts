// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/formulas/address.ts — cells and ranges as Excel names them: "B2", "$B$2:D10", "C:C", "Sales!A1:B3". */

/** Names of sheets, tables and columns differ by more than their case. */
export const isSameName = (a: string, b: string): boolean => a === b || a.toLowerCase() === b.toLowerCase();

export const ROWS_MAX = 1_048_576;
export const COLUMNS_MAX = 16_384;
/** Characters a cell holds at most. */
export const TEXT_MOST = 32_767;

/** A block of cells, both corners included, counted from 1. */
export interface Area {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

/** Every cell of a block, row by row. */
export function* cellsIn({ top, left, bottom, right }: Area): Generator<[row: number, column: number]> {
  for (let row = top; row <= bottom; row++)
    for (let column = left; column <= right; column++) yield [row, column];
}
/** Whether a cell is in a block. */
export const isInside = ({ top, left, bottom, right }: Area, row: number, column: number): boolean =>
  row >= top && row <= bottom && column >= left && column <= right;

interface Corner {
  row: number | null;
  column: number | null;
  fixedRow: boolean;
  fixedColumn: boolean;
}

/** A reference as written: a missing row or column means the whole of it. */
export interface Reference {
  sheet: string | null;
  from: Corner;
  to: Corner | null;
}

export function columnName(column: number): string {
  let name = "";
  for (let left = column; left > 0; left = Math.floor((left - 1) / 26))
    name = String.fromCharCode(65 + ((left - 1) % 26)) + name;
  return name;
}

export const columnNumber = (letters: string): number =>
  [...letters.toUpperCase()].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0);

export const cellName = (row: number, column: number): string => `${columnName(column)}${row}`;

const CORNER = /^(\$?)([A-Za-z]{0,3})(\$?)(\d{0,7})$/u;

function readCorner(text: string): Corner | null {
  const [, first = "", letters = "", second = "", digits = ""] = CORNER.exec(text) ?? [];
  if (!letters && !digits) return null;
  const row = digits ? Number(digits) : null;
  const column = letters ? columnNumber(letters) : null;
  if ((row !== null && (row < 1 || row > ROWS_MAX)) || (column !== null && column > COLUMNS_MAX)) return null;
  // Without letters, the only "$" is the row's.
  return {
    row,
    column,
    fixedColumn: letters !== "" && first === "$",
    fixedRow: (letters ? second : first || second) === "$",
  };
}

/** Reads a reference, with or without its sheet; null when it is not one. */
export function readReference(text: string): Reference | null {
  const bang = text.lastIndexOf("!");
  const name = text.slice(0, Math.max(0, bang));
  const sheet = bang < 0 ? null : name.startsWith("'") ? name.slice(1, -1).replaceAll("''", "'") : name;
  const [start = "", end, extra] = text.slice(bang + 1).split(":");
  if (extra !== undefined) return null;
  const from = readCorner(start.trim());
  const to = end === undefined ? null : readCorner(end.trim());
  if (from === null || (end !== undefined && to === null)) return null;
  const whole = from.row === null || from.column === null;
  if (
    to === null
      ? whole
      : (from.row === null) !== (to.row === null) || (from.column === null) !== (to.column === null)
  )
    return null;
  return { sheet, from, to };
}

/** Whether a reference reads the same cells from everywhere. */
export const isFixed = ({ from, to }: Reference): boolean =>
  [from, to ?? from].every((c) => (c.row === null || c.fixedRow) && (c.column === null || c.fixedColumn));
export const isSameCorner = (a: Corner | null, b: Corner | null): boolean =>
  a === b || (a !== null && b !== null && a.row === b.row && a.column === b.column);

/** What a reference reads from so many rows down and columns to the right: only what has no "$" follows. Null outside the sheet. */
export function movedReference(
  { sheet, from, to }: Reference,
  rows: number,
  columns: number,
): Reference | null {
  const move = (corner: Corner): Corner => ({
    ...corner,
    row: corner.row === null || corner.fixedRow ? corner.row : corner.row + rows,
    column: corner.column === null || corner.fixedColumn ? corner.column : corner.column + columns,
  });
  const exists = ({ row, column }: Corner): boolean =>
    (row === null || (row >= 1 && row <= ROWS_MAX)) &&
    (column === null || (column >= 1 && column <= COLUMNS_MAX));
  const moved = { sheet, from: move(from), to: to && move(to) };
  return exists(moved.from) && exists(moved.to ?? moved.from) ? moved : null;
}

const cornerText = (c: Corner): string =>
  `${c.column === null ? "" : `${c.fixedColumn ? "$" : ""}${columnName(c.column)}`}${c.row === null ? "" : `${c.fixedRow ? "$" : ""}${c.row}`}`;

/** A sheet name as a formula writes it. */
export const sheetText = (name: string): string =>
  /^[\p{L}_][\p{L}\d_.]*$/u.test(name) && !/^[A-Za-z]{1,3}\d+$|^r\d*c\d*$/iu.test(name)
    ? name
    : `'${name.replaceAll("'", "''")}'`;

export const referenceText = ({ sheet, from, to }: Reference): string =>
  `${sheet === null ? "" : `${sheetText(sheet)}!`}${cornerText(from)}${to === null ? "" : `:${cornerText(to)}`}`;

/** The block a reference covers; whole rows and columns stop at the edge of the sheet. */
export function areaOf({ from, to }: Reference): Area {
  const end = to ?? from;
  const rows = [from.row ?? 1, end.row ?? ROWS_MAX];
  const columns = [from.column ?? 1, end.column ?? COLUMNS_MAX];
  return {
    top: Math.min(...rows),
    bottom: Math.max(...rows),
    left: Math.min(...columns),
    right: Math.max(...columns),
  };
}

/** "B2:D10" → its block; null when the text is not a range of cells. */
export function readArea(text: string): Area | null {
  const reference = readReference(text.trim());
  return reference && areaOf(reference);
}

/** A block as text; `fixed` writes the "$" that chart and name references need. */
export function areaText({ top, left, bottom, right }: Area, fixed = false): string {
  const at = (row: number, column: number): string =>
    fixed ? `$${columnName(column)}$${row}` : cellName(row, column);
  return top === bottom && left === right ? at(top, left) : `${at(top, left)}:${at(bottom, right)}`;
}
