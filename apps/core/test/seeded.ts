// SPDX-License-Identifier: MIT
/** apps/core/test/seeded.ts — arbitrary input of the proof tests: a small seeded generator (mulberry32), so a failing case can be replayed, and the text of a value that JSON cannot write whole, to see that a reader changed nothing. */
export function generator(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const snapshot = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) =>
    typeof x === "bigint" || x === undefined || (typeof x === "number" && !Number.isFinite(x))
      ? `<${String(x)}>`
      : x,
  );
