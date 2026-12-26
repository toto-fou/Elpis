// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/formulas/functions/criteria.ts — SUMIFS and its kind: the most selective criterion finds the rows, the others are tried on them. */
import { WORK } from "../column";
import type { Block, ColumnValues, Span } from "../column";
import { CellError, cellError, criterion, VALUE } from "../values";
import type { Criterion } from "../values";
import { average, range, sum, val } from "./arguments";
import type { Argument, Functions, Situation } from "./arguments";

/** A column of a range with the criterion its cells must pass. */
interface Test extends Criterion {
  list: ColumnValues;
  top: number;
}
/** Rows a test leaves, when they are known without reading the cells, and the tests this answers. */
function candidates(
  test: Test,
  tests: readonly Test[],
  rows: number,
  worth: number,
): { spans: Span[]; answered: Test[] } | null {
  const { list, top, key } = test;
  const bottom = top + rows - 1;
  if (key !== undefined) return { spans: [list.rowsOf(key, top, bottom)], answered: [test] };
  if (test.bounds === undefined) return null;
  // ">=" and "<" on the same column make one interval.
  const answered = tests.filter((t) => t.bounds && t.list === list && t.top === top);
  const all = answered.flatMap((t) => t.bounds ?? []);
  const least = Math.max(...all.map((b) => b.least));
  const most = Math.min(...all.map((b) => b.most));
  const bounds = {
    least,
    most,
    isOpenLow: all.some((b) => b.least === least && b.isOpenLow),
    isOpenHigh: all.some((b) => b.most === most && b.isOpenHigh),
  };
  const spans = list.rowsWithin(bounds, top, bottom, worth);
  return spans && { spans, answered };
}
const sizeOf = (spans: readonly Span[]): number =>
  spans.reduce((n, { from, to }) => n + Math.max(0, to - from), 0);

/** Counts the cells that pass every (range, criterion) pair and gives their places in the ranges to `visit`. */
function selected(
  args: readonly Argument[],
  from: number,
  { effort }: Situation,
  visit: ((row: number, column: number) => void) | null,
): number {
  const pairs: { block: Block; wanted: Criterion }[] = [];
  for (let i = from; i + 1 < args.length; i += 2)
    pairs.push({ block: range(args, i), wanted: criterion(val(args, i + 1)) });
  const [first] = pairs;
  if (first === undefined) throw cellError(VALUE);
  const { rows, columns } = first.block;
  if (pairs.some(({ block }) => block.rows !== rows || block.columns !== columns)) throw cellError(VALUE);
  let count = 0;
  for (let column = 0; column < columns; column++) {
    const tests = pairs.map(({ block, wanted }): Test => ({
      ...wanted,
      list: block.list(column),
      top: block.top,
    }));
    // The most selective test gives the rows; the others are tried on them.
    let best: ReturnType<typeof candidates> = null;
    // Those that ask for one value first: they cost nothing, and may spare the others.
    for (const test of tests.toSorted((a, b) => Number(a.key === undefined) - Number(b.key === undefined))) {
      const worth = best ? sizeOf(best.spans) : rows;
      const found = candidates(test, tests, rows, worth);
      if (found && (best === null || sizeOf(found.spans) < worth)) best = found;
    }
    const left = tests.filter((test) => !best?.answered.includes(test));
    const passes = (row: number): boolean =>
      left.every(({ test, list, top }) => test(list.values[top + row] ?? null));
    if (best === null) {
      const [{ list, top }] = tests as [Test];
      effort.spend(rows * WORK);
      list.each(top, top + rows - 1, (_, at) => {
        if (!passes(at - top)) return;
        count += 1;
        visit?.(at - top, column);
      });
      continue;
    }
    const start = best.answered[0]?.top ?? 0;
    if (left.length === 0 && visit === null) {
      count += sizeOf(best.spans);
      continue;
    }
    effort.spend(sizeOf(best.spans) * WORK);
    for (const span of best.spans)
      for (let i = span.from; i < span.to; i++) {
        const row = (span.rows[i] ?? 0) - start;
        if (!passes(row)) continue;
        count += 1;
        visit?.(row, column);
      }
  }
  return count;
}

/** Numbers of `target` where the pairs from `from` on are met. */
function picked(args: readonly Argument[], target: Block, from: number, at: Situation): number[] {
  const lists = target.lists;
  const found: number[] = [];
  selected(args, from, at, (row, column) => {
    const value = lists[column]?.values[target.top + row];
    if (value instanceof CellError) throw value;
    if (typeof value === "number") found.push(value);
  });
  return found;
}
/** SUMIF(range, criterion, [sum range]): the range summed takes the size of the one tested. */
function pickedIf(args: readonly Argument[], at: Situation): number[] {
  const tested = range(args, 0);
  const target = args[2]?.given ? range(args, 2).part(0, 0, tested.rows, tested.columns) : tested;
  return picked(args.slice(0, 2), target, 0, at);
}
/** SUMIFS(sum range, range, criterion, …): all of one size. */
function pickedIfs(args: readonly Argument[], at: Situation): number[] {
  const [target, tested] = [range(args, 0), range(args, 1)];
  if (target.rows !== tested.rows || target.columns !== tested.columns) throw cellError(VALUE);
  return picked(args, target, 1, at);
}
const mostOf = (items: readonly number[]): number => items.reduce((a, b) => Math.max(a, b), items[0] ?? 0);
const leastOf = (items: readonly number[]): number => items.reduce((a, b) => Math.min(a, b), items[0] ?? 0);

export const CRITERIA: Functions = {
  SUMIF: (args, at) => sum(pickedIf(args, at)),
  AVERAGEIF: (args, at) => average(pickedIf(args, at)),
  COUNTIF: (args, at) => selected(args, 0, at, null),
  COUNTIFS: (args, at) => selected(args, 0, at, null),
  SUMIFS: (args, at) => sum(pickedIfs(args, at)),
  AVERAGEIFS: (args, at) => average(pickedIfs(args, at)),
  MAXIFS: (args, at) => mostOf(pickedIfs(args, at)),
  MINIFS: (args, at) => leastOf(pickedIfs(args, at)),
};
