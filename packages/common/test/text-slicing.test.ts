// SPDX-License-Identifier: MIT
/** packages/common/test/text-slicing.test.ts — `safeSlice` against `String.prototype.slice`, and the `trimChars` family. */
import { describe, expect, it } from "vitest";
import { safeSlice, trimChars, trimEndChars, trimStartChars } from "../src";

const isHigh = (c: number): boolean => c >= 0xd800 && c <= 0xdbff;
const isLow = (c: number): boolean => c >= 0xdc00 && c <= 0xdfff;

function rng(seed: number): () => number {
  let x = seed;
  return () => {
    x = (x * 1664525 + 1013904223) >>> 0;
    return x / 2 ** 32;
  };
}

const ALPHABET = ["a", "b", "é", "\u{1F600}", "\u{10000}", "\ud83d", "\ude00", " ", "/"];
const BOUNDS = [
  undefined,
  0,
  1,
  2,
  3,
  5,
  -1,
  -2,
  -4,
  100,
  -100,
  1.5,
  -1.5,
  0.9,
  Number.NaN,
  Infinity,
  -Infinity,
];

function randomText(next: () => number): string {
  let s = "";
  for (let n = Math.floor(next() * 9); n > 0; n--) s += ALPHABET[Math.floor(next() * ALPHABET.length)]!;
  return s;
}

/** True when the cut at `index` falls inside a surrogate pair of `text`. */
const cutsPair = (text: string, index: number): boolean =>
  index > 0 && index < text.length && isHigh(text.charCodeAt(index - 1)) && isLow(text.charCodeAt(index));

function resolve(value: number | undefined, length: number): number {
  if (value === undefined) return length;
  const n = Math.trunc(value) || 0;
  return n < 0 ? Math.max(length + n, 0) : Math.min(n, length);
}

describe("safeSlice", () => {
  it("equals slice when no cut falls inside a surrogate pair (fuzz)", () => {
    const next = rng(42);
    let compared = 0;
    for (let i = 0; i < 5000; i++) {
      const text = randomText(next);
      const start = BOUNDS[Math.floor(next() * BOUNDS.length)] ?? 0;
      const end = BOUNDS[Math.floor(next() * BOUNDS.length)];
      const a = resolve(start, text.length);
      const b = resolve(end, text.length);
      if (cutsPair(text, a) || cutsPair(text, b)) continue;
      compared++;
      expect(safeSlice(text, start, end), JSON.stringify([text, start, end])).toBe(text.slice(start, end));
    }
    expect(compared).toBeGreaterThan(2000);
  });

  it("is never longer than slice and at most one unit shorter per cut (fuzz)", () => {
    const next = rng(7);
    for (let i = 0; i < 5000; i++) {
      const text = randomText(next);
      const start = BOUNDS[Math.floor(next() * BOUNDS.length)] ?? 0;
      const end = BOUNDS[Math.floor(next() * BOUNDS.length)];
      const plain = text.slice(start, end);
      const safe = safeSlice(text, start, end);
      expect(safe.length).toBeLessThanOrEqual(plain.length);
      expect(plain.length - safe.length).toBeLessThanOrEqual(2);
      expect(plain.includes(safe)).toBe(true);
    }
  });

  it("drops the orphan low surrogate at the start and the orphan high surrogate at the end", () => {
    const text = "a\u{1F600}b";
    expect(safeSlice(text, 2)).toBe("b");
    expect(safeSlice(text, 0, 2)).toBe("a");
    expect(safeSlice(text, 2, 3)).toBe("");
    expect(safeSlice(text, 0, 1)).toBe("a");
    expect(safeSlice(text, 1, 3)).toBe("\u{1F600}");
    expect(safeSlice(text, -2)).toBe("b");
    expect(safeSlice(text, 0, -2)).toBe("a");
    expect(safeSlice("\u{1F600}", 1)).toBe("");
    expect(safeSlice("\u{1F600}", 0, 1)).toBe("");
  });

  it("leaves a lone surrogate already in the text alone", () => {
    expect(safeSlice("a\ud83db", 0, 2)).toBe("a\ud83d");
    expect(safeSlice("a\ud83db", 2)).toBe("b");
    expect(safeSlice("a\ude00b", 1)).toBe("\ude00b");
    expect(safeSlice("a\ude00b", 0, 2)).toBe("a\ude00");
    expect(safeSlice("\ud83d", 0)).toBe("\ud83d");
  });

  it("handles negative, fractional, NaN and out-of-range bounds like slice", () => {
    expect(safeSlice("abcdef", 0, -2)).toBe("abcd");
    expect(safeSlice("abcdef", -3)).toBe("def");
    expect(safeSlice("abcdef", 1.9, 3.9)).toBe("bc");
    expect(safeSlice("abcdef", Number.NaN, 2)).toBe("ab");
    expect(safeSlice("abcdef", 0, Number.NaN)).toBe("");
    expect(safeSlice("abcdef", 10)).toBe("");
    expect(safeSlice("abcdef", -10, 100)).toBe("abcdef");
    expect(safeSlice("abcdef", 4, 2)).toBe("");
    expect(safeSlice("", 0, 5)).toBe("");
  });
});

describe("trimChars family", () => {
  const SETS = ["/", ".", "0", " .;:", "\n", "{}", "%", "\"'", "-_", "`", "|"];

  it.each(SETS)("strips %j from both ends and from one end", (chars) => {
    const c = chars[0]!;
    const d = chars[chars.length - 1]!;
    const text = `${c}${d}${c}core${d}${c}${d}`;
    expect(trimChars(text, chars)).toBe("core");
    expect(trimStartChars(text, chars)).toBe(`core${d}${c}${d}`);
    expect(trimEndChars(text, chars)).toBe(`${c}${d}${c}core`);
  });

  it("keeps inner occurrences and characters outside the set", () => {
    expect(trimChars("//a/b//", "/")).toBe("a/b");
    expect(trimChars(" .;:x. y;: ", " .;:")).toBe("x. y");
    expect(trimChars("0012300", "0")).toBe("123");
    expect(trimChars("{{a}b}", "{}")).toBe("a}b");
  });

  it("returns the text unchanged for empty chars, and an empty text for empty text", () => {
    expect(trimChars("  x  ", "")).toBe("  x  ");
    expect(trimStartChars("  x  ", "")).toBe("  x  ");
    expect(trimEndChars("  x  ", "")).toBe("  x  ");
    expect(trimChars("", "/")).toBe("");
    expect(trimStartChars("", "/")).toBe("");
    expect(trimEndChars("", "/")).toBe("");
  });

  it("returns an empty text when the text is made only of chars", () => {
    expect(trimChars("////", "/")).toBe("");
    expect(trimStartChars("-_-_", "-_")).toBe("");
    expect(trimEndChars("-_-_", "-_")).toBe("");
  });

  it("works on UTF-16 units, as the helpers it replaces did", () => {
    expect(trimChars("\ud83dx\ud83d", "\ud83d")).toBe("x");
    expect(trimChars("\u{1F600}x", "\ud83d")).toBe("\ude00x");
  });

  it("runs in linear time on a long run of slashes", () => {
    const run = "/".repeat(2_000_000);
    const started = performance.now();
    expect(trimChars(`${run}a${run}`, "/")).toBe("a");
    expect(trimEndChars(`x${run}`, "/")).toBe("x");
    expect(trimStartChars(`${run}x`, "/")).toBe("x");
    expect(trimChars(run, "/")).toBe("");
    expect(trimEndChars(`${run}x`, "/")).toBe(`${run}x`);
    expect(performance.now() - started).toBeLessThan(2000);
  });
});
