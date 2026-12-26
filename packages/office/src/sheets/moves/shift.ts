// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/moves/shift.ts — rows or columns added to a sheet or removed from it: where every index, block and reference goes. */
import { COLUMNS_MAX, isSameName, ROWS_MAX } from "../formulas/address";
import type { Area, Reference } from "../formulas/address";

/** Rows or columns added to a sheet, or removed from it, all at once. */
export class Shift {
  readonly sheet: string;
  readonly axis: "row" | "column";
  /** What is added, and before which one; null when some are removed. */
  readonly added: { at: number; count: number } | null;
  /** Each change: its first row or column, how many it adds (below 0, removes), and how many those before it add. */
  private readonly cuts: readonly { at: number; count: number; before: number }[];

  private constructor(
    sheet: string,
    axis: "row" | "column",
    changes: readonly { at: number; count: number }[],
  ) {
    this.sheet = sheet;
    this.axis = axis;
    let before = 0;
    this.cuts = changes.map(({ at, count }) => {
      const cut = { at, count, before };
      before += count;
      return cut;
    });
    this.added = changes[0] && changes[0].count > 0 ? changes[0] : null;
  }

  static add(sheet: string, axis: "row" | "column", at: number, count: number): Shift {
    return new Shift(sheet, axis, [{ at, count }]);
  }

  static remove(sheet: string, axis: "row" | "column", indexes: readonly number[]): Shift {
    const spans: { at: number; count: number }[] = [];
    for (const n of [...new Set(indexes)].sort((a, b) => a - b)) {
      const last = spans.at(-1);
      if (last && last.at - last.count === n) last.count -= 1;
      else spans.push({ at: n, count: -1 });
    }
    return new Shift(sheet, axis, spans);
  }

  /** What is on each side of every change. */
  get edges(): { before: number; after: number }[] {
    return this.cuts.map(({ at, count }) => ({ before: at - 1, after: count < 0 ? at - count : at }));
  }

  private place(index: number): { to: number; isGone: boolean } {
    let [low, high] = [0, this.cuts.length];
    while (low < high) {
      const middle = (low + high) >>> 1;
      if ((this.cuts[middle]?.at ?? 0) <= index) low = middle + 1;
      else high = middle;
    }
    const cut = this.cuts[low - 1];
    if (cut === undefined) return { to: index, isGone: false };
    const isGone = cut.count < 0 && index < cut.at - cut.count;
    return { to: isGone ? cut.at + cut.before : index + cut.before + cut.count, isGone };
  }

  /** Where a row or column goes; null when it is removed. */
  index(index: number): number | null {
    const { to, isGone } = this.place(index);
    return isGone ? null : to;
  }

  /** Where what is attached to a row or column goes: to the next one when it is removed. */
  anchor(index: number): number {
    return this.place(index).to;
  }

  /** What is left of consecutive rows or columns, up to the edge of the sheet; null when nothing is. */
  span(first: number, last: number): [number, number] | null {
    const [start, end] = [this.place(first), this.place(last)];
    const most = this.axis === "row" ? ROWS_MAX : COLUMNS_MAX;
    const high = Math.min(most, end.isGone ? end.to - 1 : end.to);
    return high < start.to ? null : [start.to, high];
  }

  /** What is left of a block; null when nothing is. */
  area(area: Area): Area | null {
    const { top, bottom, left, right } = area;
    const span = this.axis === "row" ? this.span(top, bottom) : this.span(left, right);
    if (span === null) return null;
    const [first, last] = span;
    return this.axis === "row"
      ? { ...area, top: first, bottom: last }
      : { ...area, left: first, right: last };
  }

  /** What a reference written in the sheet `home` becomes; null when all it reads is removed. */
  reference(reference: Reference, home: string): Reference | null {
    const { sheet, from, to } = reference;
    const { axis } = this;
    if (!isSameName(sheet ?? home, this.sheet)) return reference;
    const [first, last] = [from[axis], (to ?? from)[axis]];
    if (first === null || last === null) return reference;
    const span = this.span(Math.min(first, last), Math.max(first, last));
    if (span === null) return null;
    const [start, end] = first <= last ? span : [span[1], span[0]];
    if (start === first && end === last) return reference;
    return { ...reference, from: { ...from, [axis]: start }, to: to && { ...to, [axis]: end } };
  }
}
