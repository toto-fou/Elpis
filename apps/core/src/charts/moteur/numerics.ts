// SPDX-License-Identifier: MIT
/** apps/core/src/charts/moteur/numerics.ts — sums, quartiles, powers of ten and integer conversions of the chart engine, with the exact rounding the chart outputs depend on. */
import { fixedText } from "@elpis/common";

import { ChartDataError } from "./errors";

/** `x` rounded to `digits` decimals, ties to even; a non-finite `x` is returned as it is. */
export function rounded(x: number, digits: number): number {
  return Number.isFinite(x) ? Number(fixedText(x, digits)) : x;
}

/** Element `i` of a list (negative from the end); a list too short is data the engine cannot draw. */
export function item<T>(a: readonly T[], i: number): T {
  const idx = i < 0 ? a.length + i : i;
  if (idx < 0 || idx >= a.length) throw new ChartDataError("list index out of range");
  return a[idx] as T;
}

/** A term of a sum: its value and whether it is a float (written `5.0`) or an integer (written `5`). */
export interface Terme {
  readonly v: number;
  readonly f: boolean;
}

export const flottant = (v: number): Terme => ({ v, f: true });
export const entier = (v: number): Terme => ({ v, f: false });

/** Sum of terms: integers added exactly first, then floats with Neumaier compensation; the result is a float as soon as one term is. */
export function sommeTermes(ts: readonly Terme[]): Terme {
  let i = 0;
  let acc = 0;
  while (i < ts.length && !item(ts, i).f) acc += item(ts, i++).v;
  if (i === ts.length) return entier(acc);
  let f = acc + item(ts, i++).v;
  let c = 0;
  for (; i < ts.length; i++) {
    const { v: x, f: estFlottant } = item(ts, i);
    if (estFlottant) {
      const t = f + x;
      c += Math.abs(f) >= Math.abs(x) ? f - t + x : x - t + f;
      f = t;
    } else f += x;
  }
  if (c !== 0 && Number.isFinite(c)) f += c;
  return flottant(f);
}

/** Compensated sum of floats (0 for an empty list). */
export function compensatedSum(xs: readonly number[]): number {
  return sommeTermes(xs.map(flottant)).v;
}

/** First minimum of a list; an empty list is data the engine cannot draw. */
export function minListe(xs: readonly number[]): number {
  if (xs.length === 0) throw new ChartDataError("min() iterable argument is empty");
  return xs.reduce((m, x) => (x < m ? x : m));
}

/** First maximum of a list; an empty list is data the engine cannot draw. */
export function maxListe(xs: readonly number[]): number {
  if (xs.length === 0) throw new ChartDataError("max() iterable argument is empty");
  return xs.reduce((m, x) => (x > m ? x : m));
}

const croissant = (a: number, b: number): number => (a < b ? -1 : a > b ? 1 : 0);

/** The numbers in ascending order, as a new list. */
export function triee(xs: readonly number[]): number[] {
  return [...xs].sort(croissant);
}

/** Quartiles (at least two values) by the inclusive method, or the exclusive one. */
export function quartiles(donnees: readonly number[], exclusive = false): [number, number, number] {
  const data = triee(donnees);
  const m = data.length + (exclusive ? 1 : -1);
  const at = (i: number): number => {
    const j = Math.max(exclusive ? 1 : 0, Math.min(data.length - 1, Math.floor((i * m) / 4)));
    const delta = i * m - j * 4;
    const k = exclusive ? j - 1 : j;
    return (item(data, k) * (4 - delta) + item(data, k + 1) * delta) / 4;
  };
  return [at(1), at(2), at(3)];
}

/** Median (at least one value). */
export function median(donnees: readonly number[]): number {
  const data = triee(donnees);
  const n = data.length;
  if (n % 2 === 1) return item(data, (n - 1) / 2);
  return (item(data, n / 2 - 1) + item(data, n / 2)) / 2;
}

/** A whole number as a float; one beyond the largest double is data the engine cannot draw. */
export function enFlottant(x: bigint | number): number {
  const v = Number(x);
  if (typeof x === "bigint" && !Number.isFinite(v))
    throw new ChartDataError("int too large to convert to float");
  return v;
}

/** First of `steps` × 10^k that covers a positive number (else the last), k being the power of ten below it; a whole product is exact. */
export function palierRond(v: number, steps: readonly number[]): bigint | number {
  const e = plancherLog10(v);
  const paliers = steps.map((m) =>
    e >= 0 && Number.isInteger(m) ? BigInt(m) * 10n ** BigInt(e) : m * Number(`1e${e}`),
  );
  return paliers.find((p) => p >= v) ?? item(paliers, -1);
}

/** A finite float; NaN and infinity cannot become an integer. */
function entierFini(x: number): number {
  if (Number.isNaN(x)) throw new ChartDataError("cannot convert float NaN to integer");
  if (!Number.isFinite(x)) throw new ChartDataError("cannot convert float infinity to integer");
  return x;
}

/** Ceiling of a finite float. */
export function ceilFinite(x: number): number {
  return Math.ceil(entierFini(x));
}

/** Floor of a finite float. */
export function floorFinite(x: number): number {
  return Math.floor(entierFini(x));
}

/** Integer part of a finite float. */
export function truncFinite(x: number): number {
  return Math.trunc(entierFini(x));
}

/** Floor of the decimal logarithm of a positive number. */
export function plancherLog10(v: number): number {
  return floorFinite(Math.log10(v));
}
