// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/formulas/functions/arrays.ts — functions whose result fills several cells: a list filtered, sorted, without doubles. */
import { blockOf, WORK } from "../column";
import type { Block } from "../column";
import { CellError, cellError, compare, toTruth, VALUE } from "../values";
import type { Scalar } from "../values";
import { any, named, num, range, truth, values } from "./arguments";
import type { Argument, Functions, Situation } from "./arguments";

/** Rows of a block, for what works on rows. */
function rowsOf(block: Block, { effort }: Situation): Scalar[][] {
  effort.spend(block.rows * block.columns * WORK);
  const lists = block.lists.map(({ values: all }) => all);
  return Array.from({ length: block.rows }, (_, r) => lists.map((all) => all[block.top + r] ?? null));
}
const turned = (rows: readonly (readonly Scalar[])[]): Scalar[][] =>
  (rows[0] ?? []).map((_, c) => rows.map((row) => row[c] ?? null));
/** The block some rows make; none is an error, for a result has at least one cell. */
function made(rows: Scalar[][], { effort }: Situation): Block {
  if (rows.length === 0 || rows[0]?.length === 0) throw cellError("#CALC!");
  effort.spend(rows.length * (rows[0]?.length ?? 0));
  return blockOf(turned(rows), effort);
}
/** Works on the rows of the first argument, or on its columns when `isAcross`. */
function onLines(
  args: readonly Argument[],
  isAcross: boolean,
  at: Situation,
  change: (lines: Scalar[][]) => Scalar[][],
): Block {
  const rows = rowsOf(range(args, 0), at);
  return made(isAcross ? turned(change(turned(rows))) : change(rows), at);
}

/** Order of two values, blanks last whatever the direction. */
function order(a: Scalar, b: Scalar, way: number): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  return compare(a, b) * way;
}
/** Direction asked by the argument that follows a key. */
function wayOf(args: readonly Argument[], i: number): number {
  const way = num(args, i, 1);
  if (Math.abs(way) !== 1) throw cellError(VALUE);
  return way;
}

/** The first lines, or the last ones when the number is below 0. */
const kept = (lines: Scalar[][], count: number): Scalar[][] =>
  count >= 0 ? lines.slice(0, count) : lines.slice(count);
const left = (lines: Scalar[][], count: number): Scalar[][] =>
  count >= 0 ? lines.slice(count) : lines.slice(0, count);
/** TAKE and DROP: a part of the rows, then of the columns. */
const part =
  (cut: (lines: Scalar[][], count: number) => Scalar[][]) =>
  (args: readonly Argument[], at: Situation): Block => {
    let rows = rowsOf(range(args, 0), at);
    if (args[1]?.given) rows = cut(rows, Math.trunc(num(args, 1)));
    if (args[2]?.given) rows = turned(cut(turned(rows), Math.trunc(num(args, 2))));
    return made(rows, at);
  };
/** CHOOSEROWS and CHOOSECOLS: the lines of the numbers given, counted from the end below 0. */
const choosing =
  (isAcross: boolean) =>
  (args: readonly Argument[], at: Situation): Block =>
    onLines(args, isAcross, at, (lines) =>
      args.slice(1).map((arg) => {
        const n = arg.value();
        const line = typeof n === "number" ? lines.at(n > 0 ? Math.trunc(n) - 1 : Math.trunc(n)) : undefined;
        if (line === undefined || n === 0) throw cellError(VALUE);
        return line;
      }),
    );
/** Blocks one after the other; the missing cells are errors, as in Excel. */
function stacked(parts: readonly Scalar[][][]): Scalar[][] {
  const width = parts.reduce((most, rows) => Math.max(most, rows[0]?.length ?? 0), 0);
  return parts.flatMap((rows) =>
    rows.map((row) =>
      Array.from({ length: width }, (_, c) => (c < row.length ? (row[c] ?? null) : cellError("#N/A"))),
    ),
  );
}

export const ARRAYS: Functions = {
  TRANSPOSE: (args, at) => made(turned(rowsOf(range(args, 0), at)), at),
  FILTER: (args, at) => {
    const [block, test] = [range(args, 0), range(args, 1)];
    const isAcross = test.rows === 1 && block.columns === test.columns && block.columns > 1;
    const keeps = values(args.slice(1, 2));
    if (keeps.length !== (isAcross ? block.columns : block.rows)) throw cellError(VALUE);
    const isKept = (_: unknown, i: number): boolean => {
      const keep = keeps[i] ?? null;
      if (keep instanceof CellError) throw keep;
      return toTruth(keep);
    };
    if (!keeps.some(isKept) && args[2]?.given) return any(args, 2);
    return onLines(args, isAcross, at, (lines) => lines.filter(isKept));
  },
  SORT: (args, at) => {
    const [key, way] = [Math.trunc(num(args, 1, 1)) - 1, wayOf(args, 2)];
    return onLines(args, truth(args, 3, false), at, (lines) => {
      if (key < 0 || key >= (lines[0]?.length ?? 0)) throw cellError(VALUE);
      return lines.sort((a, b) => order(a[key] ?? null, b[key] ?? null, way));
    });
  },
  SORTBY: (args, at) => {
    const isAcross = range(args, 0).rows === 1;
    const keys = args
      .slice(1)
      .flatMap((arg, i) => (i % 2 === 0 ? [{ by: values([arg]), way: wayOf(args, i + 2) }] : []));
    return onLines(args, isAcross, at, (lines) => {
      if (keys.some(({ by }) => by.length !== lines.length)) throw cellError(VALUE);
      return lines
        .map((line, i) => ({ line, i }))
        .sort((a, b) =>
          keys.reduce((found, { by, way }) => found || order(by[a.i] ?? null, by[b.i] ?? null, way), 0),
        )
        .map(({ line }) => line);
    });
  },
  UNIQUE: (args, at) =>
    onLines(args, truth(args, 1, false), at, (lines) => {
      const times = new Map<string, { line: Scalar[]; count: number }>();
      for (const line of lines) {
        const key = JSON.stringify(line.map((v) => (typeof v === "string" ? v.toLowerCase() : v)));
        const same = times.get(key);
        if (same) same.count += 1;
        else times.set(key, { line, count: 1 });
      }
      return [...times.values()].flatMap(({ line, count }) =>
        truth(args, 2, false) && count > 1 ? [] : [line],
      );
    }),
  SEQUENCE: (args, at) => {
    const { start, step, ...size } = named(args, ["rows", "columns", "start", "step"], 1);
    const [rows, columns] = [Math.trunc(size.rows), Math.trunc(size.columns)];
    if (rows < 1 || columns < 1) throw cellError(VALUE);
    at.effort.spend(rows * columns);
    return made(
      Array.from({ length: rows }, (_, r) =>
        Array.from({ length: columns }, (__, c) => start + (r * columns + c) * step),
      ),
      at,
    );
  },
  TAKE: part(kept),
  DROP: part(left),
  CHOOSECOLS: choosing(true),
  CHOOSEROWS: choosing(false),
  VSTACK: (args, at) => made(stacked(args.map((arg) => rowsOf(arg.block(), at))), at),
  HSTACK: (args, at) => made(turned(stacked(args.map((arg) => turned(rowsOf(arg.block(), at))))), at),
};
