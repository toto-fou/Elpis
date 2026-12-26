// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/formulas/column.ts — values side by side while formulas are computed, with what is worked out once for all of them: running sums, rows by value, numbers in order. */
import { UnreadFormula } from "./tree";
import { CellError, numberIn } from "./values";
import type { Bounds, Scalar } from "./values";

/** What computing with a value costs, when reading a cell costs 1. */
export const WORK = 10;

/** Work of all the formulas, counted in cells read: beyond some seconds of it, they are left to Excel. */
export class Effort {
  private left = 80_000_000;

  spend(cells: number): void {
    this.left -= cells;
    if (this.left < 0) throw new UnreadFormula("too many cells to read");
  }
}

/** What a stretch of cells adds up to. */
export interface Totals {
  sum: number;
  /** Numbers, and cells that hold anything. */
  count: number;
  filled: number;
  /** Whether one of them is an error. */
  failed: boolean;
}

/** Whether what was read from one row to another can go on from `top`. */
const covers = ({ start, end }: { start: number; end: number }, top: number): boolean =>
  top >= start && top <= end + 1;

/** Blocks up to this many rows are read directly. */
const SHORT = 24;

/** Sums from a first row to each next one: any stretch is the difference of two, so a running total stays linear. */
class RunningSums {
  readonly start: number;
  /** Sums, what their rounding lost, numbers, filled cells and errors before each row. */
  private readonly high = [0];
  private readonly low = [0];
  private readonly count = [0];
  private readonly filled = [0];
  private readonly failed = [0];

  constructor(start: number) {
    this.start = start;
  }

  /** Last row read. */
  get end(): number {
    return this.start + this.high.length - 2;
  }

  between(values: readonly Scalar[], top: number, bottom: number): Totals {
    const read = this.high.length - 1;
    let [high = 0, low = 0, count = 0, filled = 0, failed = 0] = [
      this.high[read],
      this.low[read],
      this.count[read],
      this.filled[read],
      this.failed[read],
    ];
    for (let row = this.start + read; row <= bottom; row++) {
      const value = values[row] ?? null;
      if (typeof value === "number") {
        const next = high + value;
        const part = next - high;
        low += high - (next - part) + (value - part);
        high = next;
        count += 1;
      } else if (value instanceof CellError) failed += 1;
      if (value !== null) filled += 1;
      this.high.push(high);
      this.low.push(low);
      this.count.push(count);
      this.filled.push(filled);
      this.failed.push(failed);
    }
    const [from, to] = [top - this.start, bottom - this.start + 1];
    const over = (sums: readonly number[]): number => (sums[to] ?? 0) - (sums[from] ?? 0);
    return {
      sum: over(this.high) + over(this.low),
      count: over(this.count),
      filled: over(this.filled),
      failed: over(this.failed) > 0,
    };
  }
}

/** Place of the first item not under `wanted` in a list in order, or of the first beyond it. */
export function placeOf(list: ArrayLike<number>, wanted: number, beyond: boolean): number {
  let [low, high] = [0, list.length];
  while (low < high) {
    const middle = (low + high) >>> 1;
    const item = list[middle] ?? 0;
    if (item < wanted || (beyond && item === wanted)) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** Rows in order, from one place of the list to another. */
export interface Span {
  rows: readonly number[];
  from: number;
  to: number;
}

/** What a cell is found by: a number, even written as a text, or a text whatever its case. */
export function keyOf(value: Scalar): number | string | null {
  if (typeof value === "number") return value;
  return typeof value === "string" ? (numberIn(value) ?? value.toLowerCase()) : null;
}

/** The rows of each value, from a first row on. */
class Places {
  readonly start: number;
  /** Last row read. */
  end: number;
  private readonly rows = new Map<number | string, number[]>();
  /** Distinct numbers in order, once the same rows are asked twice. */
  private order: Float64Array | null = null;
  private asked = 0;
  /** Whether a text reads as a number, which a comparison may not take for one. */
  private hasDigits = false;

  constructor(start: number) {
    this.start = start;
    this.end = start - 1;
  }

  extend(values: readonly Scalar[], bottom: number): void {
    for (let row = this.end + 1; row <= bottom; row++) {
      const key = keyOf(values[row] ?? null);
      if (key === null) continue;
      if (typeof key === "number" && typeof values[row] === "string") this.hasDigits = true;
      const same = this.rows.get(key);
      if (same) same.push(row);
      else this.rows.set(key, [row]);
      this.order = null;
    }
    this.end = Math.max(this.end, bottom);
  }

  private span(rows: readonly number[], top: number, bottom: number): Span {
    return {
      rows,
      from: top <= this.start ? 0 : placeOf(rows, top, false),
      to: bottom >= this.end ? rows.length : placeOf(rows, bottom, true),
    };
  }

  of(key: number | string, top: number, bottom: number): Span {
    return this.span(this.rows.get(key) ?? [], top, bottom);
  }

  /** Rows of the numbers within bounds; null the first time, or beyond `worth` numbers, when reading the cells costs less. */
  within(
    { least, most, isOpenLow, isOpenHigh }: Bounds,
    top: number,
    bottom: number,
    worth: number,
  ): Span[] | null {
    if (this.hasDigits) return null;
    if (this.order === null) {
      const isFirst = this.asked !== this.end;
      this.asked = this.end;
      if (isFirst) return null;
      this.order = Float64Array.from([...this.rows.keys()].filter((k) => typeof k === "number")).sort();
    }
    const [from, to] = [placeOf(this.order, least, isOpenLow), placeOf(this.order, most, !isOpenHigh)];
    if (to - from > worth) return null;
    return Array.from(this.order.subarray(from, Math.max(from, to)), (n) => this.of(n, top, bottom));
  }
}

/** The values of a column by row. Those asked for are final: what is worked out of them is kept. */
export class ColumnValues {
  readonly values: Scalar[];
  private readonly effort: Effort;
  private sums: RunningSums | null = null;
  private places: Places | null = null;
  private reach: { top: number; bottom: number; least: number; most: number } | null = null;
  private readonly orders = new Map<string, Float64Array>();

  constructor(values: Scalar[], effort: Effort) {
    this.values = values;
    this.effort = effort;
  }

  /** Reads the values one by one. */
  each(top: number, bottom: number, visit: (value: Scalar, row: number) => void): void {
    this.effort.spend(bottom - top + 1);
    for (let row = top; row <= bottom; row++) visit(this.values[row] ?? null, row);
  }

  totals(top: number, bottom: number): Totals {
    if (bottom - top < SHORT) return new RunningSums(top).between(this.values, top, bottom);
    if (!this.sums || !covers(this.sums, top)) this.sums = new RunningSums(top);
    this.effort.spend(Math.max(0, bottom - this.sums.end));
    return this.sums.between(this.values, top, bottom);
  }

  /** Its least and largest numbers: infinite when it has none. */
  extremes(top: number, bottom: number): { least: number; most: number } {
    const known = this.reach?.top === top && this.reach.bottom <= bottom ? this.reach : null;
    let { least, most } = known ?? { least: Infinity, most: -Infinity };
    this.each((known?.bottom ?? top - 1) + 1, bottom, (value) => {
      if (value instanceof CellError) throw value;
      if (typeof value !== "number") return;
      if (value < least) least = value;
      if (value > most) most = value;
    });
    this.reach = { top, bottom, least, most };
    return this.reach;
  }

  /** Its numbers, the smallest first. */
  sorted(top: number, bottom: number): Float64Array {
    const key = `${top}:${bottom}`;
    const known = this.orders.get(key);
    if (known) return known;
    const numbers: number[] = [];
    this.effort.spend((bottom - top + 1) * WORK);
    this.each(top, bottom, (value) => {
      if (value instanceof CellError) throw value;
      if (typeof value === "number") numbers.push(value);
    });
    const order = Float64Array.from(numbers).sort();
    this.orders.set(key, order);
    return order;
  }

  private placed(top: number, bottom: number): Places {
    if (!this.places || !covers(this.places, top)) this.places = new Places(top);
    this.effort.spend(Math.max(0, bottom - this.places.end));
    this.places.extend(this.values, bottom);
    return this.places;
  }

  /** Rows that hold a value. */
  rowsOf(key: number | string, top: number, bottom: number): Span {
    return this.placed(top, bottom).of(key, top, bottom);
  }

  /** Rows whose number is within bounds; null when it is quicker to read them all. */
  rowsWithin(bounds: Bounds, top: number, bottom: number, worth: number): Span[] | null {
    const spans = this.placed(top, bottom).within(bounds, top, bottom, worth);
    this.effort.spend((spans?.length ?? 0) * WORK);
    return spans;
  }
}

/** Where a block takes its values: a sheet, whose formulas are computed when they are read, or the result of an operation. */
export interface BlockSource {
  /** Whether these are the cells of a sheet. */
  readonly isSheet?: boolean;
  /** A column, its values known from a row to another. */
  column: (index: number, top: number, bottom: number) => ColumnValues;
  cell: (row: number, column: number) => Scalar;
  /** Rows SUBTOTAL leaves out of a column: other subtotals, and hidden rows. */
  leftOut?: (index: number, top: number, bottom: number, manual: boolean) => ReadonlySet<number>;
}

/** A range of cells, or what an operation on one gives; nothing is read before it is asked. */
export class Block {
  private readonly source: BlockSource;
  readonly top: number;
  readonly left: number;
  readonly rows: number;
  readonly columns: number;

  constructor(source: BlockSource, top: number, left: number, rows: number, columns: number) {
    this.source = source;
    this.top = top;
    this.left = left;
    this.rows = rows;
    this.columns = columns;
  }

  get bottom(): number {
    return this.top + this.rows - 1;
  }

  /** Whether it is a range of cells rather than a computed result. */
  get isRange(): boolean {
    return this.source.isSheet ?? false;
  }

  /** One of its columns, from 0: its values go from `top` to `bottom`. */
  list(column: number): ColumnValues {
    return this.source.column(this.left + column, this.top, this.bottom);
  }

  get lists(): ColumnValues[] {
    return Array.from({ length: this.columns }, (_, c) => this.list(c));
  }

  /** One value, counted from 0; the others are not read. */
  at(row: number, column: number): Scalar {
    return this.source.cell(this.top + row, this.left + column);
  }

  /** A part of it: some rows and columns, or as many as asked from its corner. */
  part(row: number, column: number, rows: number, columns: number): Block {
    return new Block(this.source, this.top + row, this.left + column, rows, columns);
  }

  /** Reads the values row by row. */
  each(visit: (value: Scalar) => void): void {
    if (this.columns === 1) {
      this.list(0).each(this.top, this.bottom, visit);
      return;
    }
    const { lists } = this;
    for (let row = this.top; row <= this.bottom; row++) for (const list of lists) list.each(row, row, visit);
  }

  /** The same cells as SUBTOTAL sees them. */
  visible(manual: boolean, effort: Effort): Block {
    const { source, top, bottom, left, columns } = this;
    const out = Array.from(
      { length: columns },
      (_, c) => source.leftOut?.(left + c, top, bottom, manual) ?? new Set<number>(),
    );
    if (out.every((rows) => rows.size === 0)) return this;
    return blockOf(
      out.map((rows, c) => {
        const { values } = this.list(c);
        return Array.from({ length: this.rows }, (_, r) =>
          rows.has(top + r) ? null : (values[top + r] ?? null),
        );
      }),
      effort,
    );
  }
}

/** Computed values as a block, given column by column. */
export function blockOf(columns: Scalar[][], effort: Effort): Block {
  const lists = columns.map((values) => new ColumnValues(values, effort));
  const list = (index: number): ColumnValues => lists[index] ?? new ColumnValues([], effort);
  return new Block(
    { column: list, cell: (row, column) => list(column).values[row] ?? null },
    0,
    0,
    columns[0]?.length ?? 0,
    columns.length,
  );
}
