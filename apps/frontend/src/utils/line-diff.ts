// SPDX-License-Identifier: MIT
/** apps/frontend/src/utils/line-diff.ts — comparison of two lists of lines: what differs between their common start and end, the LCS table, the hunks (add/mod/del, 1-indexed in the "after" text). */

interface Hunk {
  type: "add" | "mod" | "del";
  start: number;
  end: number;
}

/** Largest table of `lcsTable` (cells). */
export const MAX_CELLS = 4000000;

/** What differs between two lists of lines, their common start and end set aside: first place, last place in each. */
export function changedSpan(a: readonly string[], b: readonly string[]): [number, number, number] {
  let top = 0;
  while (top < a.length && top < b.length && a[top] === b[top]) top++;
  let ea = a.length - 1;
  let eb = b.length - 1;
  while (ea >= top && eb >= top && a[ea] === b[eb]) {
    ea--;
    eb--;
  }
  return [top, ea, eb];
}

/** Longest common subsequence of two lists of lines: its length from the places `i` and `j`. */
export function lcsTable(a: readonly string[], b: readonly string[]): (i: number, j: number) => number {
  const width = b.length + 1;
  const dp = new Int32Array((a.length + 1) * width);
  const cell = (i: number, j: number): number => dp[i * width + j] ?? 0;
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      dp[i * width + j] = a[i] === b[j] ? cell(i + 1, j + 1) + 1 : Math.max(cell(i + 1, j), cell(i, j + 1));
  return cell;
}

export function hunks(before?: readonly string[] | null, after?: readonly string[] | null): Hunk[] {
  const a = before ?? [];
  const b = after ?? [];
  const [top, ea, eb] = changedSpan(a, b);
  const A = a.slice(top, ea + 1);
  const B = b.slice(top, eb + 1);
  const out: Hunk[] = [];
  if (!A.length && !B.length) return out;
  if (!A.length) return [{ type: "add", start: top + 1, end: top + B.length }];
  if (!B.length) return [{ type: "del", start: top + 1, end: top + 1 }];
  if (A.length * B.length > MAX_CELLS) return [{ type: "mod", start: top + 1, end: top + B.length }];
  const N = A.length;
  const M = B.length;
  const cell = lcsTable(A, B);
  let ii = 0;
  let jj = 0;
  let del = 0;
  let add = 0;
  let blockStart = 0;
  const flush = (): void => {
    if (!del && !add) return;
    if (add && del) out.push({ type: "mod", start: top + blockStart + 1, end: top + blockStart + add });
    else if (add) out.push({ type: "add", start: top + blockStart + 1, end: top + blockStart + add });
    else out.push({ type: "del", start: top + blockStart + 1, end: top + blockStart + 1 });
    del = 0;
    add = 0;
  };
  while (ii < N || jj < M) {
    if (ii < N && jj < M && A[ii] === B[jj]) {
      flush();
      ii++;
      jj++;
      blockStart = jj;
    } else if (jj >= M || (ii < N && cell(ii + 1, jj) >= cell(ii, jj + 1))) {
      if (!del && !add) blockStart = jj;
      del++;
      ii++;
    } else {
      if (!del && !add) blockStart = jj;
      add++;
      jj++;
    }
  }
  flush();
  return out;
}

/** Splits a text into lines (\n, \r\n or \r). */
export function lines(text: unknown): string[] {
  return String(text == null ? "" : text).split(/\r\n|\r|\n/);
}
