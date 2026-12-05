// SPDX-License-Identifier: MIT
/** packages/http/test/file-reply-proof.test.ts — 10,000 seeded Range headers: merged ranges inside the file, or the one malformed or unsatisfiable error; never another throw. */
import { describe, expect, it } from "vitest";

import { parseRangeHeader, PlageInsatisfiable, PlageMalformee } from "../src";

const CASES = 10_000;

/** Mulberry32: a small seeded generator, so every run sees the same inputs. */
function generator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T>(random: () => number, items: readonly T[]): T =>
  items[Math.floor(random() * items.length)] as T;

const NUMBERS = [
  "",
  "0",
  "1",
  "5",
  "9",
  "10",
  "99",
  "99999999999999999999",
  "+1",
  "1_0",
  "\u0663",
  " 2",
  "a",
];
const SEPARATORS = [",", ", ", " ,", ",,", ";"];
const UNITS = ["BYTES", " bytes ", "items", ""];

/** A Range header: a unit (`bytes` most often), `=`, then one to three `<start>-<end>` pieces of odd and plain numbers. */
function header(random: () => number): string {
  const piece = (): string => `${pick(random, NUMBERS)}${random() < 0.9 ? "-" : ""}${pick(random, NUMBERS)}`;
  let out = `${random() < 0.9 ? "bytes" : pick(random, UNITS)}${random() < 0.95 ? "=" : ""}${piece()}`;
  for (let n = Math.floor(random() * 3); n > 0; n--) out += pick(random, SEPARATORS) + piece();
  return out;
}

describe("arbitrary Range headers", () => {
  it("sorted, disjoint ranges inside the file, or PlageMalformee / PlageInsatisfiable", () => {
    const random = generator(808);
    let parsed = 0;
    for (let i = 0; i < CASES; i++) {
      const h = header(random);
      const size = Math.floor(random() * 20);
      let ranges: [number, number][];
      try {
        ranges = parseRangeHeader(h, size);
      } catch (e) {
        expect(e instanceof PlageMalformee || e instanceof PlageInsatisfiable, `${h} / ${size}`).toBe(true);
        continue;
      }
      parsed++;
      ranges.forEach(([start, end], k) => {
        const inside =
          Number.isSafeInteger(start) && 0 <= start && start < size && start <= end && end <= size;
        const after = k === 0 || start > (ranges[k - 1] as [number, number])[1];
        expect(inside && after, `${h} / ${size}`).toBe(true);
      });
    }
    expect(parsed).toBeGreaterThan(1_000);
  });
});
