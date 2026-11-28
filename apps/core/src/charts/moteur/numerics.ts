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

/** Exact sum rounded once (Shewchuk partial sums). */
export function exactSum(xs: readonly number[]): number {
  const p: number[] = [];
  for (const brut of xs) {
    let x = brut;
    let k = 0;
    for (let y of p) {
      if (Math.abs(x) < Math.abs(y)) [x, y] = [y, x];
      const hi = x + y;
      const lo = y - (hi - x);
      if (!Number.isFinite(hi) && Number.isFinite(brut))
        throw new ChartDataError("intermediate overflow in fsum");
      if (lo !== 0) p[k++] = lo;
      x = hi;
    }
    p.length = k;
    if (x !== 0) p.push(x);
  }
  let n = p.length;
  let hi = 0;
  if (n > 0) {
    hi = item(p, --n);
    let lo = 0;
    while (n > 0) {
      const x = hi;
      const y = item(p, --n);
      hi = x + y;
      lo = y - (hi - x);
      if (lo !== 0) break;
    }
    if (n > 0 && ((lo < 0 && item(p, n - 1) < 0) || (lo > 0 && item(p, n - 1) > 0))) {
      const y = lo * 2;
      const x = hi + y;
      if (y === x - hi) hi = x;
    }
  }
  return hi;
}

const croissant = (a: number, b: number): number => (a < b ? -1 : a > b ? 1 : 0);

/** The numbers in ascending order, as a new list. */
export function triee(xs: readonly number[]): number[] {
  return [...xs].sort(croissant);
}

/** Quartiles by the inclusive method (at least two values). */
export function quartilesInclusifs(donnees: readonly number[]): [number, number, number] {
  const data = triee(donnees);
  const m = data.length - 1;
  const n = 4;
  const res = [1, 2, 3].map((i) => {
    const j = Math.floor((i * m) / n);
    const delta = i * m - j * n;
    return (item(data, j) * (n - delta) + item(data, j + 1) * delta) / n;
  });
  return [item(res, 0), item(res, 1), item(res, 2)];
}

/** Quartiles by the exclusive method (at least two values). */
export function quartilesExclusifs(donnees: readonly number[]): [number, number, number] {
  const data = triee(donnees);
  const ld = data.length;
  const m = ld + 1;
  const n = 4;
  const res = [1, 2, 3].map((i) => {
    let j = Math.floor((i * m) / n);
    j = j < 1 ? 1 : j > ld - 1 ? ld - 1 : j;
    const delta = i * m - j * n;
    return (item(data, j - 1) * (n - delta) + item(data, j) * delta) / n;
  });
  return [item(res, 0), item(res, 1), item(res, 2)];
}

/** Median (at least one value). */
export function median(donnees: readonly number[]): number {
  const data = triee(donnees);
  const n = data.length;
  if (n % 2 === 1) return item(data, (n - 1) / 2);
  return (item(data, n / 2 - 1) + item(data, n / 2)) / 2;
}

/** Mean computed with the exact sum (at least one value). */
export function arithmeticMean(donnees: readonly number[]): number {
  return exactSum(donnees) / donnees.length;
}

/** `10` to an integer power: an exact bigint when the exponent is not negative, else the nearest float. */
export function puissance10(e: number): bigint | number {
  return e >= 0 ? 10n ** BigInt(e) : Number(`1e${e}`);
}

/** A big integer as a float; one beyond the largest double is data the engine cannot draw. */
export function enFlottant(x: bigint | number): number {
  const v = Number(x);
  if (!Number.isFinite(v)) throw new ChartDataError("int too large to convert to float");
  return v;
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
