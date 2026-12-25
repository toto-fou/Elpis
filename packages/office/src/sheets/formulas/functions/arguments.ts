// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/formulas/functions/arguments.ts — how the computed functions read their arguments. */
import { attempt } from "../argument-values";
import type { Block, Effort } from "../column";
import { CellError, cellError, DIVISION, toNumber, toText, toTruth, VALUE } from "../values";
import type { Scalar } from "../values";

/** An argument, computed only when it is asked for: IF reads one branch. */
export interface Argument {
  readonly given: boolean;
  /** Whether it is a range or a computed block rather than one value. */
  readonly isBlock: boolean;
  value: () => Scalar;
  /** What it is, one value or several. */
  any: () => Scalar | Block;
  block: () => Block;
}
export interface Situation {
  /** Today, as a day number with its fraction. */
  now: number;
  row: number;
  column: number;
  effort: Effort;
}
export type Compute = (args: readonly Argument[], at: Situation) => Scalar | Block;

export const num = (args: readonly Argument[], i: number, fallback = 0): number =>
  args[i]?.given ? toNumber(args[i].value()) : fallback;
/** Several numbers in the order of the arguments, each under its name. */
export const named = <K extends string>(
  args: readonly Argument[],
  names: readonly K[],
  fallback = 0,
): Record<K, number> =>
  Object.fromEntries(names.map((name, i) => [name, num(args, i, fallback)])) as Record<K, number>;
export const str = (args: readonly Argument[], i: number): string =>
  args[i]?.given ? toText(args[i].value()) : "";
/** An argument handed on as it is, for a function that chooses among them. */
export const any = (args: readonly Argument[], i: number): Scalar | Block => args[i]?.any() ?? null;
export const val = (args: readonly Argument[], i: number): Scalar => args[i]?.value() ?? null;
export const truth = (args: readonly Argument[], i: number, fallback: boolean): boolean =>
  args[i]?.given ? toTruth(args[i].value()) : fallback;
/** An argument that must be a range. */
export function range(args: readonly Argument[], i: number): Block {
  const block = args[i]?.block();
  if (block === undefined) throw cellError(VALUE);
  return block;
}

/** Every value of the arguments, ranges read row by row. */
export function values(args: readonly Argument[]): Scalar[] {
  const read: Scalar[] = [];
  for (const a of args)
    if (a.isBlock) a.block().each((v) => read.push(v));
    else read.push(a.value());
  return read;
}

/** The numbers of the arguments as SUM reads them: texts and blanks of a range are skipped, those given alone converted. */
export function numbers(args: readonly Argument[]): number[] {
  const read: number[] = [];
  for (const a of args)
    if (a.isBlock)
      a.block().each((v) => {
        if (v instanceof CellError) throw v;
        if (typeof v === "number") read.push(v);
      });
    else if (a.given) read.push(toNumber(a.value()));
  return read;
}

/** A sum without the drift of binary fractions (Neumaier). */
export function sum(items: readonly number[]): number {
  let [total, lost] = [0, 0];
  for (const v of items) {
    const next = total + v;
    lost += Math.abs(total) >= Math.abs(v) ? total - next + v : v - next + total;
    total = next;
  }
  return total + lost;
}

export function mean({ sum: total, count }: { sum: number; count: number }): number {
  if (count === 0) throw cellError(DIVISION);
  return total / count;
}

export const average = (items: readonly number[]): number => mean({ sum: sum(items), count: items.length });

/** The value of an argument, an error included. */
export const caught = (args: readonly Argument[], i: number): Scalar => attempt(() => val(args, i));
export const one =
  (compute: (x: number) => number): Compute =>
  (args) =>
    compute(num(args, 0));

/** What is computed under each name. */
export type Functions = Readonly<Record<string, Compute>>;
