// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/formulas/functions/numbers.ts — sums, statistics and arithmetic. */
import { placeOf } from "../column";
import { CellError, cellError, DIVISION, MISSING, NUMBER, operate, toNumber, VALUE } from "../values";
import type { Scalar } from "../values";
import { average, caught, mean, num, numbers, one, range, sum, values } from "./arguments";
import type { Argument, Functions } from "./arguments";

/** Sum and count of the numbers of the arguments. */
function added(args: readonly Argument[]): { sum: number; count: number } {
  const sums: number[] = [];
  let count = 0;
  for (const a of args)
    if (a.isBlock) {
      const block = a.block();
      for (const list of block.lists) {
        const totals = list.totals(block.top, block.bottom);
        // The first error is the result.
        if (totals.failed) list.extremes(block.top, block.bottom);
        sums.push(totals.sum);
        count += totals.count;
      }
    } else if (a.given) {
      sums.push(toNumber(a.value()));
      count += 1;
    }
  return { sum: sum(sums), count };
}

/** The numbers of the arguments, the smallest first. */
function sorted(args: readonly Argument[]): ArrayLike<number> {
  const block = args.length === 1 && args[0]?.isBlock ? args[0].block() : null;
  if (block?.columns === 1) return block.list(0).sorted(block.top, block.bottom);
  return numbers(args).sort((a, b) => a - b);
}

/** How many values of the arguments count: cells through their sums, others by `counts`. */
const counted = (
  args: readonly Argument[],
  what: "count" | "filled",
  counts: (value: Scalar) => boolean,
): number =>
  args.reduce((n, a) => {
    if (!a.isBlock) return n + (counts(caught([a], 0)) ? 1 : 0);
    const block = a.block();
    return block.lists.reduce((m, list) => m + list.totals(block.top, block.bottom)[what], n);
  }, 0);

/** Least or largest number of the arguments; 0 without any. */
function extreme(args: readonly Argument[], end: "least" | "most"): number {
  const found = args.flatMap((a) => {
    if (!a.isBlock) return a.given ? [toNumber(a.value())] : [];
    const block = a.block();
    return block.lists.map((list) => list.extremes(block.top, block.bottom)[end]);
  });
  const result = found.reduce(
    (a, b) => (end === "least" ? Math.min(a, b) : Math.max(a, b)),
    end === "least" ? Infinity : -Infinity,
  );
  return Number.isFinite(result) ? result : 0;
}

function variance(items: readonly number[], sample: boolean): number {
  const count = items.length - (sample ? 1 : 0);
  if (count <= 0) throw cellError(DIVISION);
  const middle = average(items);
  return sum(items.map((v) => (v - middle) ** 2)) / count;
}

function percentile(order: ArrayLike<number>, share: number): number {
  if (order.length === 0 || share < 0 || share > 1) throw cellError(NUMBER);
  const at = share * (order.length - 1);
  const low = order[Math.floor(at)] ?? 0;
  return low + ((order[Math.ceil(at)] ?? low) - low) * (at - Math.floor(at));
}

/** The n-th number from one end. */
function nth(order: ArrayLike<number>, place: number, isLargest: boolean): number {
  const at = Math.ceil(place) - 1;
  const found = order[isLargest ? order.length - 1 - at : at];
  if (at < 0 || found === undefined) throw cellError(NUMBER);
  return found;
}

/** Numbers in pairs from two ranges of one size: a pair with a text or a blank is left out. */
function pairs(args: readonly Argument[]): { xs: number[]; ys: number[]; x: number; y: number } {
  const [first, second] = [values(args.slice(0, 1)), values(args.slice(1, 2))];
  if (first.length !== second.length) throw cellError(MISSING);
  const [xs, ys]: [number[], number[]] = [[], []];
  for (const [i, a] of first.entries()) {
    const b = second[i];
    if (typeof a !== "number" || typeof b !== "number") continue;
    xs.push(a);
    ys.push(b);
  }
  return { xs, ys, x: average(xs), y: average(ys) };
}
/** Sum of the products of the distances to the means. */
const together = (as: readonly number[], a: number, bs: readonly number[], b: number): number =>
  sum(as.map((v, i) => (v - a) * ((bs[i] ?? 0) - b)));

/** The line y = slope × x + origin nearest to known points, given as Excel does: the ys first. */
function line(args: readonly Argument[]): { slope: number; origin: number } {
  const { xs: ys, ys: xs, x: y, y: x } = pairs(args);
  const spread = together(xs, x, xs, x);
  if (spread === 0) throw cellError(DIVISION);
  const slope = together(xs, x, ys, y) / spread;
  return { slope, origin: y - slope * x };
}
function correlation(args: readonly Argument[]): number {
  const { xs, ys, x, y } = pairs(args);
  const spread = Math.sqrt(together(xs, x, xs, x) * together(ys, y, ys, y));
  if (spread === 0) throw cellError(DIVISION);
  return together(xs, x, ys, y) / spread;
}
const divisor = (a: number, b: number): number => (b === 0 ? a : divisor(b, a % b));
/** The whole numbers of the arguments, none below 0. */
function wholes(args: readonly Argument[]): number[] {
  const read = numbers(args).map(Math.trunc);
  if (read.some((n) => n < 0)) throw cellError(NUMBER);
  return read;
}

/** The multiple of a step near a number; Excel refuses a step of the other sign. */
function multiple(args: readonly Argument[], how: (x: number) => number, isStrict = false): number {
  const [value, step] = [num(args, 0), num(args, 1, 1)];
  if (step === 0 || value === 0) return 0;
  if (step < 0 ? value > 0 : isStrict && value < 0) throw cellError(NUMBER);
  return round(how(Number((value / step).toPrecision(15))) * step, 10);
}

/** Rounds half away from zero on the decimal digits, as Excel does (2.675 → 2.68). */
function round(value: number, digits: number, how: (x: number) => number = Math.round): number {
  const scaled = Math.abs(digits) > 300 ? value : Number((Math.abs(value) * 10 ** digits).toPrecision(15));
  const result = (Math.sign(value) * how(scaled)) / 10 ** digits;
  return Number.isFinite(result) ? Number(result.toPrecision(15)) : value;
}

/** What the first argument of SUBTOTAL asks, from 1. */
const SUBTOTALS = "AVERAGE COUNT COUNTA MAX MIN PRODUCT STDEV STDEVP SUM VAR VARP".split(" ");
export const NUMBERS: Functions = {
  SUM: (args) => added(args).sum,
  PRODUCT: (args) => {
    const read = numbers(args);
    return read.length > 0 ? read.reduce((a, b) => a * b) : 0;
  },
  SUMSQ: (args) => sum(numbers(args).map((v) => v * v)),
  AVERAGE: (args) => mean(added(args)),
  MIN: (args) => extreme(args, "least"),
  MAX: (args) => extreme(args, "most"),
  COUNT: (args) => counted(args, "count", (v) => typeof v === "number"),
  COUNTA: (args) => counted(args, "filled", () => true),
  COUNTBLANK: (args) => {
    const block = range(args, 0);
    let filled = 0;
    block.each((v) => {
      if (v !== null && v !== "") filled += 1;
    });
    return block.rows * block.columns - filled;
  },
  MEDIAN: (args) => percentile(sorted(args), 0.5),
  LARGE: (args) => nth(sorted(args.slice(0, 1)), num(args, 1), true),
  SMALL: (args) => nth(sorted(args.slice(0, 1)), num(args, 1), false),
  RANK: (args) => {
    const [value, order, isRising] = [num(args, 0), sorted(args.slice(1, 2)), num(args, 2) !== 0];
    const [first, after] = [placeOf(order, value, false), placeOf(order, value, true)];
    if (first === after) throw cellError(MISSING);
    return isRising ? first + 1 : order.length - after + 1;
  },
  STDEV: (args) => Math.sqrt(variance(numbers(args), true)),
  STDEVP: (args) => Math.sqrt(variance(numbers(args), false)),
  VAR: (args) => variance(numbers(args), true),
  VARP: (args) => variance(numbers(args), false),
  PERCENTILE: (args) => percentile(sorted(args.slice(0, 1)), num(args, 1)),
  QUARTILE: (args) => percentile(sorted(args.slice(0, 1)), num(args, 1) / 4),
  SUBTOTAL: (args, at) => {
    const code = num(args, 0);
    const compute = NUMBERS[SUBTOTALS[(code % 100) - 1] ?? ""];
    if (compute === undefined) throw cellError(VALUE);
    const seen = args.slice(1).map((a): Argument => {
      const block = a.block().visible(code > 100, at.effort);
      return { given: true, isBlock: true, value: () => null, any: () => block, block: () => block };
    });
    return compute(seen, at);
  },
  SUMPRODUCT: (args) => {
    const columns = args.map((a) => values([a]));
    const [first = []] = columns;
    if (columns.some((c) => c.length !== first.length)) throw cellError(VALUE);
    return sum(
      first.map((_, i) => {
        let product = 1;
        for (const cells of columns) {
          const cell = cells[i] ?? null;
          if (cell instanceof CellError) throw cell;
          product *= typeof cell === "number" ? cell : 0;
        }
        return product;
      }),
    );
  },
  AVERAGEA: (args) => {
    const read = values(args).filter((v) => v !== null);
    return average(read.map((v) => (typeof v === "string" ? 0 : toNumber(v))));
  },
  MODE: (args) => {
    const times = new Map<number, number>();
    for (const v of numbers(args)) times.set(v, (times.get(v) ?? 0) + 1);
    const [value, most] = [...times].reduce((a, b) => (b[1] > a[1] ? b : a), [0, 1]);
    if (most < 2) throw cellError(MISSING);
    return value;
  },
  GEOMEAN: (args) => {
    const read = numbers(args);
    if (read.length === 0 || read.some((v) => v <= 0)) throw cellError(NUMBER);
    return Math.exp(sum(read.map(Math.log)) / read.length);
  },
  CORREL: correlation,
  RSQ: (args) => correlation(args) ** 2,
  SLOPE: (args) => line(args).slope,
  INTERCEPT: (args) => line(args).origin,
  FORECAST: (args) => {
    const { slope, origin } = line(args.slice(1));
    return origin + slope * num(args, 0);
  },

  ABS: one(Math.abs),
  INT: one(Math.floor),
  SIGN: one(Math.sign),
  SQRT: one(Math.sqrt),
  EXP: one(Math.exp),
  LN: one(Math.log),
  LOG10: one(Math.log10),
  LOG: (args) => {
    const [value, base] = [num(args, 0), num(args, 1, 10)];
    if (base === 1) throw cellError(DIVISION);
    return base === 10 ? Math.log10(value) : Math.log(value) / Math.log(base);
  },
  PI: () => Math.PI,
  POWER: (args) => operate("^", num(args, 0), num(args, 1)),
  MOD: (args) => {
    const [a, b] = [num(args, 0), num(args, 1)];
    if (b === 0) throw cellError(DIVISION);
    return a - b * Math.floor(a / b);
  },
  TRUNC: (args) => round(num(args, 0), num(args, 1), Math.trunc),
  ROUND: (args) => round(num(args, 0), num(args, 1)),
  ROUNDUP: (args) => round(num(args, 0), num(args, 1), Math.ceil),
  ROUNDDOWN: (args) => round(num(args, 0), num(args, 1), Math.floor),
  CEILING: (args) => multiple(args, Math.ceil),
  FLOOR: (args) => {
    if (num(args, 1, 1) === 0 && num(args, 0) !== 0) throw cellError(DIVISION);
    return multiple(args, Math.floor);
  },
  MROUND: (args) => multiple(args, Math.round, true),
  QUOTIENT: (args) => {
    if (num(args, 1) === 0) throw cellError(DIVISION);
    return Math.trunc(num(args, 0) / num(args, 1));
  },
  FACT: one((x) =>
    x < 0
      ? NaN
      : Array.from({ length: Math.trunc(Math.min(x, 171)) }).reduce<number>((p, _, i) => p * (i + 1), 1),
  ),
  COMBIN: (args) => {
    const [n, k] = [Math.trunc(num(args, 0)), Math.trunc(num(args, 1))];
    if (k < 0 || n < k || k > 1_000) throw cellError(NUMBER);
    return Math.round(Array.from({ length: k }).reduce<number>((p, _, i) => (p * (n - i)) / (i + 1), 1));
  },
  GCD: (args) => wholes(args).reduce(divisor, 0),
  LCM: (args) => wholes(args).reduce((a, b) => (a === 0 || b === 0 ? 0 : (a / divisor(a, b)) * b), 1),
  SIN: one(Math.sin),
  COS: one(Math.cos),
  TAN: one(Math.tan),
  ASIN: one(Math.asin),
  ACOS: one(Math.acos),
  ATAN: one(Math.atan),
  ATAN2: (args) => {
    if (num(args, 0) === 0 && num(args, 1) === 0) throw cellError(DIVISION);
    return Math.atan2(num(args, 1), num(args, 0));
  },
  RADIANS: one((x) => (x * Math.PI) / 180),
  DEGREES: one((x) => (x * 180) / Math.PI),
};
