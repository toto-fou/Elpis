// SPDX-License-Identifier: MIT
/** packages/common/src/difflib.ts — `difflib.SequenceMatcher(None, a, b)` : plus longue correspondance, blocs communs, ratio ; `unified_diff` et `get_close_matches`. */
import { comparePointsDeCode } from "./json";

/** `Match(a, b, size)` : `a[i:i+taille] == b[j:j+taille]`. */
export type Bloc = readonly [number, number, number];

/** `find_longest_match` : la plus longue, la plus à gauche dans `a` puis dans `b`. */
function plusLongue(
  a: readonly string[],
  b: readonly string[],
  b2j: ReadonlyMap<string, readonly number[]>,
  alo: number,
  ahi: number,
  blo: number,
  bhi: number,
): Bloc {
  let [besti, bestj, bestsize] = [alo, blo, 0];
  let j2len = new Map<number, number>();
  for (let i = alo; i < ahi; i++) {
    const nouveau = new Map<number, number>();
    for (const j of b2j.get(a[i] ?? "") ?? []) {
      if (j < blo) continue;
      if (j >= bhi) break;
      const k = (j2len.get(j - 1) ?? 0) + 1;
      nouveau.set(j, k);
      if (k > bestsize) [besti, bestj, bestsize] = [i - k + 1, j - k + 1, k];
    }
    j2len = nouveau;
  }
  while (besti > alo && bestj > blo && a[besti - 1] === b[bestj - 1])
    [besti, bestj, bestsize] = [besti - 1, bestj - 1, bestsize + 1];
  while (besti + bestsize < ahi && bestj + bestsize < bhi && a[besti + bestsize] === b[bestj + bestsize])
    bestsize++;
  return [besti, bestj, bestsize];
}

/** `get_matching_blocks()` : blocs triés, adjacents fusionnés, sentinelle `(len(a), len(b), 0)` en dernier ; `autojunk` retire de `b` (au moins 200 éléments) ceux qui y reviennent plus de `len(b) // 100 + 1` fois. */
export function blocsCorrespondants(a: readonly string[], b: readonly string[], autojunk = false): Bloc[] {
  const b2j = new Map<string, number[]>();
  b.forEach((x, j) => {
    const indices = b2j.get(x);
    if (indices) indices.push(j);
    else b2j.set(x, [j]);
  });
  if (autojunk && b.length >= 200) {
    const seuil = Math.floor(b.length / 100) + 1;
    for (const [x, indices] of [...b2j]) if (indices.length > seuil) b2j.delete(x);
  }
  const file: [number, number, number, number][] = [[0, a.length, 0, b.length]];
  const blocs: Bloc[] = [];
  for (let suivant = file.pop(); suivant !== undefined; suivant = file.pop()) {
    const [alo, ahi, blo, bhi] = suivant;
    const [i, j, k] = plusLongue(a, b, b2j, alo, ahi, blo, bhi);
    if (k === 0) continue;
    blocs.push([i, j, k]);
    if (alo < i && blo < j) file.push([alo, i, blo, j]);
    if (i + k < ahi && j + k < bhi) file.push([i + k, ahi, j + k, bhi]);
  }
  blocs.sort((x, y) => x[0] - y[0] || x[1] - y[1] || x[2] - y[2]);
  const sortie: Bloc[] = [];
  let [i1, j1, k1] = [0, 0, 0];
  for (const [i2, j2, k2] of blocs) {
    if (i1 + k1 === i2 && j1 + k1 === j2) k1 += k2;
    else {
      if (k1) sortie.push([i1, j1, k1]);
      [i1, j1, k1] = [i2, j2, k2];
    }
  }
  if (k1) sortie.push([i1, j1, k1]);
  sortie.push([a.length, b.length, 0]);
  return sortie;
}

/** `SequenceMatcher(None, a, b).ratio()` : `2 * correspondances / (len(a) + len(b))`, 1.0 si les deux sont vides. */
export function ratio(a: readonly string[], b: readonly string[], autojunk: boolean): number {
  const total = a.length + b.length;
  if (total === 0) return 1;
  let correspondances = 0;
  for (const [, , taille] of blocsCorrespondants(a, b, autojunk)) correspondances += taille;
  return (2 * correspondances) / total;
}

/** Hunk range `start,count` of a unified diff (`start` alone for one line, the line before for none). */
function hunkRange(start: number, end: number): string {
  const count = end - start;
  if (count === 1) return `${start + 1}`;
  return `${count ? start + 1 : start},${count}`;
}

/** Changed lines `a[i1:i2]` → `b[j1:j2]` of one hunk, the first one at `(i1, j1)`, the last one ending at `(i2, j2)`. */
interface Hunk {
  readonly i1: number;
  readonly j1: number;
  i2: number;
  j2: number;
  readonly changes: (readonly [number, number, number, number])[];
}

/** `difflib.unified_diff(a, b, fromfile, tofile, n)` (junk heuristic on): `--- `/`+++ ` headers, then one hunk per run of changes less than `2n + 1` equal lines apart, with `n` context lines; lines are written as given, so a last line without its newline runs into the next. */
export function unifiedDiff(
  a: readonly string[],
  b: readonly string[],
  o: { fromfile?: string; tofile?: string; n?: number } = {},
): string[] {
  const n = o.n ?? 3;
  const hunks: Hunk[] = [];
  let [i, j] = [0, 0];
  for (const [ai, bj, size] of blocsCorrespondants(a, b, true)) {
    if (i < ai || j < bj) {
      let hunk = hunks.at(-1);
      if (hunk === undefined || i - hunk.i2 > 2 * n)
        hunks.push((hunk = { i1: i, j1: j, i2: ai, j2: bj, changes: [] }));
      hunk.changes.push([i, ai, j, bj]);
      [hunk.i2, hunk.j2] = [ai, bj];
    }
    [i, j] = [ai + size, bj + size];
  }
  const out = hunks.length ? [`--- ${o.fromfile ?? ""}\n`, `+++ ${o.tofile ?? ""}\n`] : [];
  for (const h of hunks) {
    const [from, to] = [Math.max(0, h.i1 - n), Math.min(a.length, h.i2 + n)];
    out.push(
      `@@ -${hunkRange(from, to)} +${hunkRange(Math.max(0, h.j1 - n), Math.min(b.length, h.j2 + n))} @@\n`,
    );
    let k = from;
    for (const [i1, i2, j1, j2] of h.changes) {
      for (const line of a.slice(k, i1)) out.push(" " + line);
      for (const line of a.slice(i1, i2)) out.push("-" + line);
      for (const line of b.slice(j1, j2)) out.push("+" + line);
      k = i2;
    }
    for (const line of a.slice(k, to)) out.push(" " + line);
  }
  return out;
}

/** `difflib.get_close_matches(word, possibilities, n, cutoff)` sur les points de code : les `n` meilleures, la plus proche d'abord. */
export function getCloseMatches(
  word: string,
  possibilities: readonly string[],
  n = 3,
  cutoff = 0.6,
): string[] {
  const b = Array.from(word);
  const trouves: [number, string][] = [];
  for (const x of possibilities) {
    const a = Array.from(x);
    if (a.length + b.length === 0) {
      if (cutoff <= 1) trouves.push([1, x]);
      continue;
    }
    if ((2 * Math.min(a.length, b.length)) / (a.length + b.length) < cutoff) continue;
    const r = ratio(a, b, true);
    if (r >= cutoff) trouves.push([r, x]);
  }
  trouves.sort((p, q) => q[0] - p[0] || comparePointsDeCode(q[1], p[1]));
  return trouves.slice(0, n).map(([, x]) => x);
}
