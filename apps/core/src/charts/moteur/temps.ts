// SPDX-License-Identifier: MIT
/** apps/core/src/charts/moteur/temps.ts — wall-clock times of the Gantt chart: microseconds since 1970-01-01 read without a time zone, written in that of the process. */
import { ChartDataError } from "./errors";

export const UN_JOUR = 86_400_000_000n;
const MIN = BigInt(Date.parse("0001-01-01")) * 1000n;
const MAX = BigInt(Date.parse("9999-12-31")) * 1000n + UN_JOUR;

/** Whole units in `n`, rounded down (exact: a double loses the microsecond outside 1685 to 2255). */
const entiers = (n: bigint, unite: bigint): number => Number((n - (((n % unite) + unite) % unite)) / unite);
/** The date whose UTC fields are those of the wall clock. */
const utc = (n: bigint): Date => new Date(entiers(n, 1000n));

/** A date of the calendar, year 1 to 9999. */
export function dateValide(y: number, m: number, d: number): boolean {
  const date = new Date(0);
  date.setUTCFullYear(y, m - 1, d);
  return y >= 1 && y <= 9999 && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/** A time the calendar holds. */
export function verifier(n: bigint): bigint {
  if (n < MIN || n >= MAX) throw new ChartDataError("date value out of range");
  return n;
}

/** Midnight of a date already read (`YYYY-MM-DD`). */
export const naifDepuisIso = (s: string): bigint => BigInt(Date.parse(s)) * 1000n;

/** An instant read on the clock of the process. */
export const naifLocal = (d: Date): bigint =>
  BigInt(Math.round(d.getTime() - d.getTimezoneOffset() * 60_000)) * 1000n;

export const jour = (n: bigint): number => utc(n).getUTCDate();
export const mois = (n: bigint): number => utc(n).getUTCMonth() + 1;
export const dateIso = (n: bigint): string => utc(n).toISOString().slice(0, 10);

/** Whole days of a duration. */
export const joursDeDuree = (us: bigint): number => entiers(us, UN_JOUR);

/** A duration in days, to the microsecond. */
export function dureeJours(jours: number): bigint {
  const us = BigInt(Math.trunc(jours)) * UN_JOUR + BigInt(Math.round((jours % 1) * Number(UN_JOUR)));
  const plein = joursDeDuree(us);
  if (plein < -(2 ** 31) || plein >= 2 ** 31)
    throw new ChartDataError("Python int too large to convert to C int");
  if (Math.abs(plein) > 999_999_999)
    throw new ChartDataError(`days=${plein}; must have magnitude <= 999999999`);
  return us;
}

/** Milliseconds since 1970 of a wall-clock time, in the time zone of the process. */
export function ms(n: bigint): number {
  const u = utc(n);
  const local = new Date(2000, 0, 1, 12);
  local.setFullYear(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate());
  const whole = local.setHours(u.getUTCHours(), u.getUTCMinutes(), u.getUTCSeconds(), 0);
  const micros = Number(((n % 1_000_000n) + 1_000_000n) % 1_000_000n);
  return Math.trunc((Math.floor(whole / 1000) + micros / 1e6) * 1000);
}
