// SPDX-License-Identifier: MIT
/** packages/common/test/number-text.test.ts — the forms `integerFromText` and `decimalFromText` read under each option, `trimWhiteSpace`, and a seeded proof that the readers never throw and return only what the grammar allows. */
import { describe, expect, it } from "vitest";
import { decimalFromText, integerFromText, trimWhiteSpace } from "../src";

const HUGE = "9".repeat(400);

describe("integerFromText", () => {
  it.each<[string, number | undefined]>([
    ["12", 12],
    [" 12 ", 12],
    ["\u00a012\u3000", 12],
    ["\u008512", 12],
    ["+5", 5],
    ["-3", -3],
    ["007", 7],
    ["0", 0],
    ["9007199254740991", 9007199254740991],
    ["-9007199254740991", -9007199254740991],
    ["9007199254740992", undefined],
    [HUGE, undefined],
    ["\ufeff12", undefined],
    ["\u001c12", undefined],
    ["1_000", undefined],
    ["\u0661\u0662", undefined],
    ["12.0", undefined],
    ["1e3", undefined],
    ["0x10", undefined],
    ["12abc", undefined],
    ["Infinity", undefined],
    ["NaN", undefined],
    ["", undefined],
    [" ", undefined],
    ["+", undefined],
    ["-", undefined],
    ["+-1", undefined],
    ["1 2", undefined],
  ])("%j reads as %j", (text, expected) => {
    expect(integerFromText(text)).toBe(expected);
  });

  it("reads -0 as negative zero", () => {
    expect(Object.is(integerFromText("-0"), -0)).toBe(true);
  });

  it.each<[string, number | undefined]>([
    ["5.0", 5],
    [" -5.000 ", -5],
    ["5", 5],
    ["5.", undefined],
    ["5.01", undefined],
    [".0", undefined],
    ["5.0e0", undefined],
  ])("with zeroFraction, %j reads as %j", (text, expected) => {
    expect(integerFromText(text, { zeroFraction: true })).toBe(expected);
  });

  it.each<[string, number | undefined]>([
    ["9007199254740993", 9007199254740992],
    ["-99999999999999999999", -100000000000000000000],
    [HUGE, Number.POSITIVE_INFINITY],
    ["-" + HUGE, Number.NEGATIVE_INFINITY],
    ["1e3", undefined],
  ])("unbounded, %j reads as %j", (text, expected) => {
    expect(integerFromText(text, { unbounded: true })).toBe(expected);
  });

  it.each<[string, number | undefined]>([
    ["12", 12],
    [" 12", undefined],
    ["12\n", undefined],
  ])("untrimmed, %j reads as %j", (text, expected) => {
    expect(integerFromText(text, { trim: false })).toBe(expected);
  });

  it.each<[string, "any" | "minus" | "none", number | undefined]>([
    ["12", "none", 12],
    [" 12 ", "none", 12],
    ["+12", "none", undefined],
    ["-12", "none", undefined],
    ["-0", "none", undefined],
    [" +1", "none", undefined],
    ["12", "minus", 12],
    ["-12", "minus", -12],
    ["+12", "minus", undefined],
    ["+12", "any", 12],
  ])("%j with sign %s reads as %j", (text, sign, expected) => {
    expect(integerFromText(text, { sign })).toBe(expected);
  });
});

describe("decimalFromText", () => {
  it.each<[string, number | undefined]>([
    ["12", 12],
    ["-0.5", -0.5],
    ["+.5", 0.5],
    ["5.", 5],
    ["1e3", 1000],
    ["1E-2", 0.01],
    [" 7 ", 7],
    ["1e308", 1e308],
    ["1e309", undefined],
    [HUGE, undefined],
    ["1_0", undefined],
    ["nan", undefined],
    ["inf", undefined],
    ["-Infinity", undefined],
    ["0x10", undefined],
    ["1,5", undefined],
    [".", undefined],
    ["e3", undefined],
    ["1e", undefined],
    ["", undefined],
    ["\u0661\u0662", undefined],
    ["\ufeff7", undefined],
  ])("%j reads as %j", (text, expected) => {
    expect(decimalFromText(text)).toBe(expected);
  });

  it.each<[string, number | undefined]>([
    ["1e309", Number.POSITIVE_INFINITY],
    ["-" + HUGE, Number.NEGATIVE_INFINITY],
    ["nan", undefined],
  ])("unbounded, %j reads as %j", (text, expected) => {
    expect(decimalFromText(text, { unbounded: true })).toBe(expected);
  });

  it("untrimmed, surrounding white space is no number", () => {
    expect(decimalFromText(" 7", { trim: false })).toBeUndefined();
    expect(decimalFromText("7", { trim: false })).toBe(7);
  });
});

describe("trimWhiteSpace", () => {
  it.each<[string, string]>([
    [" \t\n a b \r\v\f", "a b"],
    ["\u00a0\u1680\u2000\u200a\u2028\u2029\u202f\u205f\u3000\u0085x\u0085", "x"],
    ["\ufeffx\ufeff", "\ufeffx\ufeff"],
    ["\u001cx\u001f", "\u001cx\u001f"],
    ["\u200bx", "\u200bx"],
    ["", ""],
  ])("%j trims to %j", (text, expected) => {
    expect(trimWhiteSpace(text)).toBe(expected);
  });
});

/** Deterministic generator of texts made of the pieces number text is confused with. */
function generatedTexts(count: number, seed: number): string[] {
  const pieces = [
    ..."0123456789",
    "+",
    "-",
    ".",
    "e",
    "E",
    "_",
    " ",
    "\t",
    "\u00a0",
    "\ufeff",
    "\u0085",
    "\u001c",
    "\u0661",
    "x",
    "0x",
    "Infinity",
    "NaN",
    ",",
    "9007199254740993",
    HUGE,
  ];
  let x = seed;
  const next = (n: number): number => {
    x = (x * 1664525 + 1013904223) >>> 0;
    return x % n;
  };
  return Array.from({ length: count }, () =>
    Array.from({ length: next(7) }, () => pieces[next(pieces.length)] ?? "").join(""),
  );
}

describe("proof over generated texts", () => {
  const texts = generatedTexts(10_000, 7);

  it("integerFromText never throws and returns only safe integers of plain integer text", () => {
    for (const text of texts) {
      for (const zeroFraction of [false, true]) {
        const n = integerFromText(text, { zeroFraction });
        if (n === undefined) continue;
        expect(Number.isSafeInteger(n), text).toBe(true);
        expect(trimWhiteSpace(text), text).toMatch(
          zeroFraction ? /^[+-]?[0-9]+(?:\.0+)?$/u : /^[+-]?[0-9]+$/u,
        );
      }
      const unbounded = integerFromText(text, { unbounded: true });
      if (unbounded !== undefined) expect(Number.isNaN(unbounded), text).toBe(false);
      if (integerFromText(text, { sign: "none" }) !== undefined)
        expect(trimWhiteSpace(text), text).toMatch(/^[0-9]+$/u);
      if (integerFromText(text, { sign: "minus" }) !== undefined)
        expect(trimWhiteSpace(text), text).toMatch(/^-?[0-9]+$/u);
    }
  });

  it("decimalFromText never throws and returns only finite numbers of plain decimal text", () => {
    for (const text of texts) {
      const n = decimalFromText(text);
      if (n === undefined) continue;
      expect(Number.isFinite(n), text).toBe(true);
      expect(trimWhiteSpace(text), text).not.toMatch(/[^0-9eE.+-]/u);
    }
  });

  it("an integer text reads as the same number as a decimal", () => {
    for (const text of texts) {
      const n = integerFromText(text);
      if (n !== undefined) expect(decimalFromText(text), text).toBe(n);
    }
  });
});
