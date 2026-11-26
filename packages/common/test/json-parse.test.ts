// SPDX-License-Identifier: MIT
/** packages/common/test/json-parse.test.ts — exact integers and rows written by the old Python core. */
import { describe, expect, it } from "vitest";
import { parseJsonExactInts, parseStoredJson } from "../src";

describe("parseJsonExactInts", () => {
  it("keeps safe integers as numbers", () => {
    expect(parseJsonExactInts("[0, -5, 9007199254740991, -9007199254740991]")).toEqual([
      0, -5, 9007199254740991, -9007199254740991,
    ]);
  });

  it("returns integers outside the safe range as bigint, at the boundary and beyond", () => {
    expect(parseJsonExactInts("[9007199254740992, 9007199254740993, -9007199254740992]")).toEqual([
      9007199254740992n,
      9007199254740993n,
      -9007199254740992n,
    ]);
    expect(
      parseJsonExactInts('{"mtime_ns": 1764000000123456789, "n": {"m": [-1764000000123456789]}}'),
    ).toEqual({
      mtime_ns: 1764000000123456789n,
      n: { m: [-1764000000123456789n] },
    });
  });

  it("leaves fractions and exponent literals as numbers, even when integral", () => {
    expect(parseJsonExactInts("[1.5, 1e5, 2.0, 12345678901234567890.0]")).toEqual([
      1.5, 100000, 2, 12345678901234567000,
    ]);
  });

  it("leaves strings, booleans and null alone and keeps -0", () => {
    const parsed = parseJsonExactInts('["9007199254740993", true, null, -0]');
    expect(parsed).toEqual(["9007199254740993", true, null, -0]);
    expect(Object.is((parsed as number[])[3], -0)).toBe(true);
  });

  it("throws on invalid JSON", () => {
    expect(() => parseJsonExactInts("{")).toThrow(SyntaxError);
  });
});

describe("parseStoredJson", () => {
  it("parses valid JSON as JSON.parse does", () => {
    expect(parseStoredJson('{"a": [1, 2.5, "x"], "b": null}')).toEqual({ a: [1, 2.5, "x"], b: null });
  });

  it("reads the bare NaN, Infinity and -Infinity of the old core as null", () => {
    expect(parseStoredJson('{"a": NaN, "b": [Infinity, -Infinity], "c": 1}')).toEqual({
      a: null,
      b: [null, null],
      c: 1,
    });
    expect(parseStoredJson("NaN")).toBeNull();
    expect(parseStoredJson("[-Infinity,NaN]")).toEqual([null, null]);
  });

  it("never touches the inside of a string", () => {
    expect(parseStoredJson('{"a": "NaN", "b": NaN, "c": "say \\"Infinity\\" -Infinity"}')).toEqual({
      a: "NaN",
      b: null,
      c: 'say "Infinity" -Infinity',
    });
  });

  it("rethrows the original error when the text is not repaired by the retry", () => {
    expect(() => parseStoredJson("{")).toThrow(SyntaxError);
    expect(() => parseStoredJson("{'a': 1}")).toThrow(SyntaxError);
    expect(() => parseStoredJson('{"a": NaNx}')).toThrow(SyntaxError);
    expect(() => parseStoredJson('{"a": NaN,}')).toThrow(SyntaxError);
  });
});
