// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/formulas/functions/lookup.ts — values found in a table by their key or by their place. */
import { blockOf, keyOf } from "../column";
import type { Block } from "../column";
import { UnreadFormula } from "../tree";
import { CellError, cellError, compare, MISSING, toText, VALUE, wildcard } from "../values";
import type { Scalar } from "../values";
import { any, num, range, str, truth, val } from "./arguments";
import type { Argument, Functions } from "./arguments";

/** Place of a value in a row or a column of cells, from 0: exact, or the last one not beyond it when they are sorted (mode 1, or -1 when the largest comes first). "*" and "?" stand for others with `jokers`. */
function placeIn(block: Block, wanted: Scalar, mode: number, jokers = true): number {
  if (wanted instanceof CellError) throw wanted;
  const isColumn = block.columns === 1;
  const { top, bottom } = block;
  const line: Scalar[] = [];
  const isPlain =
    typeof wanted === "number" || (typeof wanted === "string" && !(jokers && /[*?~]/u.test(wanted)));
  const key = isPlain ? keyOf(wanted) : null;
  if (isColumn && mode === 0 && key !== null) {
    const list = block.list(0);
    const { rows, from, to } = list.rowsOf(key, top, bottom);
    for (let i = from; i < to; i++) {
      const value = list.values[rows[i] ?? 0] ?? null;
      // "1" and "1.0" are found together, but are not the same text.
      if (typeof value === typeof wanted && compare(value, wanted) === 0) return (rows[i] ?? 0) - top;
    }
    throw cellError(MISSING);
  }
  block.each((v) => line.push(v));
  const known = (place: number): number => {
    if (place < 0) throw cellError(MISSING);
    return place;
  };
  if (mode === 0) {
    const joker = typeof wanted === "string" && !isPlain ? wildcard(wanted) : null;
    const place = line.findIndex(
      (c) =>
        c !== null &&
        !(c instanceof CellError) &&
        typeof c === typeof wanted &&
        (joker ? joker.test(toText(c)) : compare(c, wanted) === 0),
    );
    return known(place);
  }
  // Halves the line as Excel does, over the cells of the same kind only.
  const places = line.flatMap((c, i) => (c !== null && typeof c === typeof wanted ? [i] : []));
  let [low, high] = [0, places.length];
  while (low < high) {
    const middle = (low + high - 1) >>> 1;
    if (compare(line[places[middle] ?? 0] ?? null, wanted) * Math.sign(mode) <= 0) low = middle + 1;
    else high = middle;
  }
  return known(places[low - 1] ?? -1);
}
/** The value at a place of a row or of a column. */
const itemOf = (block: Block, place: number): Scalar =>
  (block.columns === 1 ? block.at(place, 0) : block.at(0, place)) ?? 0;

/** The first column of a block, or its first row when `isAcross`. */
const firstLine = (block: Block, isAcross: boolean): Block =>
  isAcross ? block.part(0, 0, 1, block.columns) : block.part(0, 0, block.rows, 1);
/** VLOOKUP, and HLOOKUP when `isAcross`: the nearest value is taken when nothing is said, not after a last comma. */
const lookingUp =
  (isAcross: boolean) =>
  (args: readonly Argument[]): Scalar => {
    const block = range(args, 1);
    const isNear = truth(args, 3, args.length < 4);
    const at = placeIn(firstLine(block, isAcross), val(args, 0), isNear ? 1 : 0);
    const line = Math.trunc(num(args, 2)) - 1;
    if (line < 0) throw cellError(VALUE);
    if (line >= (isAcross ? block.rows : block.columns)) throw cellError("#REF!");
    return (isAcross ? block.at(line, at) : block.at(at, line)) ?? 0;
  };
/** Numbers one after the other, from the first row or column of a range. */
const following = (first: number, count: number): Scalar[] =>
  Array.from({ length: count }, (_, i) => first + i);

export const LOOKUP: Functions = {
  VLOOKUP: lookingUp(false),
  HLOOKUP: lookingUp(true),
  LOOKUP: (args) => {
    const block = range(args, 1);
    const isWide = block.columns > block.rows;
    const last = isWide
      ? block.part(block.rows - 1, 0, 1, block.columns)
      : block.part(0, block.columns - 1, block.rows, 1);
    return itemOf(args[2]?.given ? range(args, 2) : last, placeIn(firstLine(block, isWide), val(args, 0), 1));
  },
  XLOOKUP: (args) => {
    if (num(args, 4) !== 0 || num(args, 5, 1) !== 1) throw new UnreadFormula("XLOOKUP by another mode");
    const [line, result] = [range(args, 1), range(args, 2)];
    try {
      const place = placeIn(line, val(args, 0), 0, false);
      const isRow = line.columns === 1;
      const found = isRow ? result.part(place, 0, 1, result.columns) : result.part(0, place, result.rows, 1);
      return found.rows === 1 && found.columns === 1 ? (found.at(0, 0) ?? 0) : found;
    } catch (error) {
      if (!(error instanceof CellError && error.code === MISSING && args[3]?.given)) throw error;
      return any(args, 3);
    }
  },
  MATCH: (args) => placeIn(range(args, 1), val(args, 0), num(args, 2, args.length < 3 ? 1 : 0)) + 1,
  XMATCH: (args) => {
    if (num(args, 2) !== 0 || num(args, 3, 1) !== 1) throw new UnreadFormula("XMATCH by another mode");
    return placeIn(range(args, 1), val(args, 0), 0, false) + 1;
  },
  INDEX: (args) => {
    const block = range(args, 0);
    const [a, b] = [Math.trunc(num(args, 1)), Math.trunc(num(args, 2))];
    const [row, column] =
      block.rows === 1 && !args[2]?.given ? [1, a] : [a, args[2]?.given || block.columns > 1 ? b : 1];
    if (row < 0 || column < 0) throw cellError(VALUE);
    if (row > block.rows || column > block.columns) throw cellError("#REF!");
    if (row > 0 && column > 0) return block.at(row - 1, column - 1) ?? 0;
    // Row or column 0 stands for all of them.
    return block.part(
      Math.max(0, row - 1),
      Math.max(0, column - 1),
      row === 0 ? block.rows : 1,
      column === 0 ? block.columns : 1,
    );
  },
  CHOOSE: (args) => {
    const at = Math.trunc(num(args, 0));
    if (at < 1 || at >= args.length) throw cellError(VALUE);
    return any(args, at);
  },
  ROW: (args, { row, effort }) => {
    if (args.length === 0) return row;
    const { top, rows } = range(args, 0);
    effort.spend(rows);
    return rows === 1 ? top : blockOf([following(top, rows)], effort);
  },
  COLUMN: (args, { column, effort }) => {
    if (args.length === 0) return column;
    const { left, columns } = range(args, 0);
    return columns === 1
      ? left
      : blockOf(
          following(left, columns).map((n) => [n]),
          effort,
        );
  },
  ROWS: (args) => range(args, 0).rows,
  COLUMNS: (args) => range(args, 0).columns,
  HYPERLINK: (args) => (args[1]?.given ? val(args, 1) : str(args, 0)),
};
