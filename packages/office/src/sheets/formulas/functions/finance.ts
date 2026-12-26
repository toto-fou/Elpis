// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/formulas/functions/finance.ts — loans, savings, rates of return and depreciation. */
import { cellError, DIVISION, NUMBER } from "../values";
import { named, num, numbers, sum } from "./arguments";
import type { Argument, Functions } from "./arguments";

/** A loan or a saving: `rate` per period, `due` 1 when payments come first in each. */
interface Plan {
  rate: number;
  periods: number;
  present: number;
  future: number;
  due: number;
}
/** What one unit is worth, and what one unit paid each period adds up to, at the end. */
function growthOf({ rate, periods, due }: Pick<Plan, "rate" | "periods" | "due">): {
  growth: number;
  series: number;
} {
  const growth = (1 + rate) ** periods;
  return { growth, series: rate === 0 ? periods : ((growth - 1) / rate) * (1 + rate * due) };
}
function paymentOf(plan: Plan): number {
  const { growth, series } = growthOf(plan);
  return -(plan.present * growth + plan.future) / series;
}
function futureOf(plan: Omit<Plan, "future">, payment: number): number {
  const { growth, series } = growthOf(plan);
  return -(plan.present * growth + payment * series);
}
/** Interest paid in one period, counted from 1. */
function interestOf(plan: Plan, period: number): number {
  if (period < 1 || period > plan.periods) throw cellError(NUMBER);
  if (period === 1) return plan.due ? 0 : -plan.present * plan.rate;
  const payment = paymentOf(plan);
  const owed = futureOf({ ...plan, periods: period - 1 - plan.due }, payment) - (plan.due ? payment : 0);
  return owed * plan.rate;
}
/** IPMT(rate, period, periods, present, [future], [due]). */
const planOf = (args: readonly Argument[]): Plan => ({
  rate: num(args, 0),
  periods: num(args, 2),
  present: num(args, 3),
  future: num(args, 4),
  due: num(args, 5) ? 1 : 0,
});
/** CUMIPMT(rate, periods, present, first, last, due): what `part` adds up to between two periods. */
function cumulated(args: readonly Argument[], part: (plan: Plan, period: number) => number): number {
  const given = named(args, ["rate", "periods", "present", "first", "last", "due"]);
  const [plan, first, last] = [{ ...given, future: 0 }, Math.trunc(given.first), Math.trunc(given.last)];
  if (plan.rate <= 0 || first < 1 || last < first || last > plan.periods) throw cellError(NUMBER);
  return sum(Array.from({ length: last - first + 1 }, (_, i) => part(plan, first + i)));
}

/** Where a function of a rate is 0, from a first guess: Newton's method, its slope measured. */
function solved(guess: number, of: (rate: number) => number): number {
  let rate = guess;
  for (let i = 0; i < 100; i++) {
    const [value, step] = [of(rate), Math.max(1e-7, Math.abs(rate) * 1e-6)];
    const next = rate - (value * 2 * step) / (of(rate + step) - of(rate - step));
    if (!Number.isFinite(next) || next <= -1) break;
    if (Math.abs(next - rate) < 1e-12) return next;
    rate = next;
  }
  if (Math.abs(of(rate)) < 1e-6) return rate;
  throw cellError(NUMBER);
}
/** Flows and the years since the first one: XNPV(…, values, dates). */
function dated(values: Argument | undefined, dates: Argument | undefined): { flow: number; years: number }[] {
  const [flows, days] = [values, dates].map((a) => (a ? numbers([a]) : []));
  if (!flows || !days || flows.length !== days.length || flows.length === 0) throw cellError(NUMBER);
  return flows.map((flow, i) => ({ flow, years: ((days[i] ?? 0) - (days[0] ?? 0)) / 365 }));
}
const presentOf = (flows: readonly { flow: number; years: number }[], rate: number): number =>
  sum(flows.map(({ flow, years }) => flow / (1 + rate) ** years));

/** A rate of a year, and the times it is paid in it. */
function yearly(args: readonly Argument[]): [rate: number, times: number] {
  const [rate, times] = [num(args, 0), Math.trunc(num(args, 1))];
  if (rate <= 0 || times < 1) throw cellError(NUMBER);
  return [rate, times];
}

export const FINANCE: Functions = {
  PMT: (args) => paymentOf(named(args, ["rate", "periods", "present", "future", "due"])),
  PV: (args) => {
    const plan = named(args, ["rate", "periods", "payment", "future", "due"]);
    const { growth, series } = growthOf(plan);
    return -(plan.future + plan.payment * series) / growth;
  },
  FV: (args) => {
    const plan = named(args, ["rate", "periods", "payment", "present", "due"]);
    return futureOf(plan, plan.payment);
  },
  IPMT: (args) => interestOf(planOf(args), num(args, 1)),
  PPMT: (args) => paymentOf(planOf(args)) - interestOf(planOf(args), num(args, 1)),
  CUMIPMT: (args) => cumulated(args, interestOf),
  CUMPRINC: (args) => cumulated(args, (plan, period) => paymentOf(plan) - interestOf(plan, period)),
  NPER: (args) => {
    const { rate, payment, present, future, due } = named(args, [
      "rate",
      "payment",
      "present",
      "future",
      "due",
    ]);
    if (rate === 0) return -(present + future) / payment;
    const paid = payment * (1 + rate * due);
    return Math.log((paid - future * rate) / (present * rate + paid)) / Math.log(1 + rate);
  },
  RATE: (args) => {
    const plan = named(args, ["periods", "payment", "present", "future", "due"]);
    return solved(num(args, 5, 0.1), (rate) => futureOf({ ...plan, rate }, plan.payment) - plan.future);
  },
  NPV: (args) => sum(numbers(args.slice(1)).map((flow, i) => flow / (1 + num(args, 0)) ** (i + 1))),
  IRR: (args) => {
    const flows = numbers(args.slice(0, 1)).map((flow, years) => ({ flow, years }));
    return solved(num(args, 1, 0.1), (rate) => presentOf(flows, rate));
  },
  XNPV: (args) => presentOf(dated(args[1], args[2]), num(args, 0)),
  XIRR: (args) => {
    const flows = dated(args[0], args[1]);
    return solved(num(args, 2, 0.1), (rate) => presentOf(flows, rate));
  },
  EFFECT: (args) => {
    const [rate, times] = yearly(args);
    return (1 + rate / times) ** times - 1;
  },
  NOMINAL: (args) => {
    const [rate, times] = yearly(args);
    return ((1 + rate) ** (1 / times) - 1) * times;
  },
  SLN: (args) => {
    const { cost, salvage, life } = named(args, ["cost", "salvage", "life"]);
    if (life === 0) throw cellError(DIVISION);
    return (cost - salvage) / life;
  },
  SYD: (args) => {
    const { cost, salvage, life, period } = named(args, ["cost", "salvage", "life", "period"]);
    if (life <= 0 || period < 1 || period > life) throw cellError(NUMBER);
    return ((cost - salvage) * (life - period + 1) * 2) / (life * (life + 1));
  },
};
