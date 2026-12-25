// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/formulas/functions/date.ts — dates and times, counted in days from the end of 1899. */
import { DAY, dateOf, serialOf } from "../days";
import { UnreadFormula } from "../tree";
import { cellError, NUMBER, numberIn } from "../values";
import { num, numbers, str } from "./arguments";
import type { Argument, Functions } from "./arguments";

function monthsLater(serial: number, months: number, end: boolean): number {
  const date = dateOf(serial);
  const [year, month] = [date.getUTCFullYear(), date.getUTCMonth() + Math.trunc(months)];
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return serialOf(year, month, end ? last : Math.min(date.getUTCDate(), last));
}
const isWeekend = (serial: number): boolean => [0, 6].includes(dateOf(serial).getUTCDay());
/** First day of the week, from 0 for Sunday, as WEEKDAY and WEEKNUM number it: 1 and 17 Sunday, 2 and 11 Monday, up to 16 Saturday. */
function firstDay(way: number): number {
  const start = way === 1 || way === 17 ? 0 : way === 2 ? 1 : way - 10;
  if (start < 0 || start > 6) throw cellError(NUMBER);
  return start;
}
/** Week of the year that holds its Thursday, counted from Monday. */
function isoWeek(day: number): number {
  const thursday = Math.floor(day) + 4 - (dateOf(day).getUTCDay() || 7);
  return Math.floor((thursday - serialOf(dateOf(thursday).getUTCFullYear(), 0, 1)) / 7) + 1;
}
const holidaysOf = (args: readonly Argument[]): Set<number> =>
  new Set(args[2]?.given ? numbers(args.slice(2, 3)) : []);
/** Seconds since midnight. */
const secondsOf = (serial: number): number => Math.round((serial - Math.floor(serial)) * 86_400) % 86_400;

/** Days from a date to another in years of twelve months of 30 days, the American way or the European one. */
function days360(from: number, to: number, isEuropean: boolean): number {
  const [start, end] = [dateOf(from), dateOf(to)];
  let [first, last] = [start.getUTCDate(), end.getUTCDate()];
  const isFebruaryEnd = (date: Date): boolean =>
    date.getUTCMonth() === 1 && new Date(date.getTime() + DAY).getUTCMonth() === 2;
  if (isEuropean) [first, last] = [Math.min(first, 30), Math.min(last, 30)];
  else {
    if (isFebruaryEnd(start) && isFebruaryEnd(end)) last = 30;
    if (isFebruaryEnd(start) || first === 31) first = 30;
    if (last === 31 && first === 30) last = 30;
  }
  const months =
    (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + end.getUTCMonth() - start.getUTCMonth();
  return months * 30 + last - first;
}

/** Mean length of the years between two dates, as YEARFRAC counts them. */
function yearLength(from: number, to: number): number {
  const [start, end] = [dateOf(from), dateOf(to)];
  const [first, last] = [start.getUTCFullYear(), end.getUTCFullYear()];
  if (monthsLater(from, 12, false) < to)
    return (serialOf(last + 1, 0, 1) - serialOf(first, 0, 1)) / (last - first + 1);
  const isLeapDayIn = [first, last].some((year) => {
    const day = serialOf(year, 1, 29);
    return dateOf(day).getUTCMonth() === 1 && (first === last || (day >= from && day <= to));
  });
  return isLeapDayIn ? 366 : 365;
}

export const DATES: Functions = {
  DATE: (args) => serialOf(num(args, 0), num(args, 1) - 1, num(args, 2)),
  YEAR: (args) => dateOf(num(args, 0)).getUTCFullYear(),
  MONTH: (args) => dateOf(num(args, 0)).getUTCMonth() + 1,
  DAY: (args) => dateOf(num(args, 0)).getUTCDate(),
  WEEKDAY: (args) => {
    const [day, way] = [dateOf(num(args, 0)).getUTCDay(), Math.trunc(num(args, 1, 1))];
    return way === 3 ? (day + 6) % 7 : ((day - firstDay(way) + 7) % 7) + 1;
  },
  ISOWEEKNUM: (args) => isoWeek(num(args, 0)),
  TODAY: (_, at) => Math.floor(at.now),
  NOW: (_, at) => at.now,
  EDATE: (args) => monthsLater(num(args, 0), num(args, 1), false),
  EOMONTH: (args) => monthsLater(num(args, 0), num(args, 1), true),
  DAYS: (args) => Math.floor(num(args, 0)) - Math.floor(num(args, 1)),
  DATEDIF: (args) => {
    const [from, to, unit] = [dateOf(num(args, 0)), dateOf(num(args, 1)), str(args, 2).toUpperCase()];
    if (to < from) throw cellError(NUMBER);
    if (unit === "D") return Math.round((to.getTime() - from.getTime()) / DAY);
    const months =
      (to.getUTCFullYear() - from.getUTCFullYear()) * 12 +
      to.getUTCMonth() -
      from.getUTCMonth() -
      (to.getUTCDate() < from.getUTCDate() ? 1 : 0);
    if (unit === "M") return months;
    if (unit === "Y") return Math.floor(months / 12);
    if (unit === "YM") return months % 12;
    if (unit === "MD" || unit === "YD") throw new UnreadFormula("days without the months or the years");
    throw cellError(NUMBER);
  },
  NETWORKDAYS: (args) => {
    const [from, to] = [Math.floor(num(args, 0)), Math.floor(num(args, 1))];
    const holidays = holidaysOf(args);
    if (Math.abs(to - from) > 40_000) throw cellError(NUMBER);
    let days = 0;
    for (let day = Math.min(from, to); day <= Math.max(from, to); day++)
      if (!isWeekend(day) && !holidays.has(day)) days += 1;
    return to < from ? -days : days;
  },
  WORKDAY: (args) => {
    const holidays = holidaysOf(args);
    let [day, left] = [Math.floor(num(args, 0)), Math.trunc(num(args, 1))];
    if (Math.abs(left) > 40_000) throw cellError(NUMBER);
    const step = Math.sign(left);
    while (left !== 0) {
      day += step;
      if (!isWeekend(day) && !holidays.has(day)) left -= step;
    }
    return day;
  },
  WEEKNUM: (args) => {
    const [day, way] = [Math.floor(num(args, 0)), num(args, 1, 1)];
    if (way === 21) return isoWeek(day);
    const first = serialOf(dateOf(day).getUTCFullYear(), 0, 1);
    return Math.floor((day - first + ((dateOf(first).getUTCDay() - firstDay(way) + 7) % 7)) / 7) + 1;
  },
  HOUR: (args) => Math.floor(secondsOf(num(args, 0)) / 3_600),
  MINUTE: (args) => Math.floor(secondsOf(num(args, 0)) / 60) % 60,
  SECOND: (args) => secondsOf(num(args, 0)) % 60,
  TIME: (args) => {
    const seconds = num(args, 0) * 3_600 + num(args, 1) * 60 + num(args, 2);
    if (seconds < 0) throw cellError(NUMBER);
    return (seconds % 86_400) / 86_400;
  },
  DAYS360: (args) => days360(num(args, 0), num(args, 1), num(args, 2) !== 0),
  YEARFRAC: (args) => {
    const [a, b] = [Math.floor(num(args, 0)), Math.floor(num(args, 1))];
    const [from, to, basis] = [Math.min(a, b), Math.max(a, b), Math.trunc(num(args, 2))];
    if (basis < 0 || basis > 4) throw cellError(NUMBER);
    if (basis === 0 || basis === 4) return days360(from, to, basis === 4) / 360;
    return (to - from) / (basis === 1 ? yearLength(from, to) : basis === 2 ? 360 : 365);
  },
  DATEVALUE: (args) => {
    const day = numberIn(str(args, 0));
    // Any other order of day and month depends on the settings of the reader.
    if (day === null || !/^\s*\d{4}-/u.test(str(args, 0)))
      throw new UnreadFormula("a date written another way");
    return Math.floor(day);
  },
};
