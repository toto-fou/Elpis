// SPDX-License-Identifier: MIT
/** packages/common/test/json-parse.test.ts — exact integers and rows written by the old Python core. */
import { describe, expect, it, vi } from "vitest";
import {
  IntegerTooLongError,
  parseJsonExactInts,
  parseJsonLongInts,
  parseJsonNonFinite,
  parseStoredJson,
  parseToolJson,
  stringifyExactInts,
} from "../src";
import { resetWarnThrottle } from "../src/errors";
import { brancherJournal } from "../src/journal";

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

  it("leaves strings, booleans and null alone and reads the literal -0 as 0", () => {
    const parsed = parseJsonExactInts('["9007199254740993", true, null, -0]');
    expect(parsed).toEqual(["9007199254740993", true, null, 0]);
    expect(Object.is((parsed as number[])[3], 0)).toBe(true);
  });

  it("accepts a float-spelled integer as a plain number (the old reader gave a float that the integer check rejected)", () => {
    expect(parseJsonExactInts('{"mtime_ns": 1.0, "n": 1e3}')).toEqual({ mtime_ns: 1, n: 1000 });
  });

  it("refuses an integer literal of more than 4300 digits, accepts one of exactly 4300", () => {
    expect(() => parseJsonExactInts(`[1${"0".repeat(4300)}]`)).toThrow(IntegerTooLongError);
    expect(() => parseJsonExactInts(`[-1${"0".repeat(4300)}]`)).toThrow(IntegerTooLongError);
    const ok = parseJsonExactInts(`[1${"0".repeat(4299)}]`) as bigint[];
    expect(ok[0]).toBe(10n ** 4299n);
    expect(parseJsonExactInts(`[1${"0".repeat(4300)}.0]`)).toEqual([Infinity]);
  });

  it("throws on invalid JSON", () => {
    expect(() => parseJsonExactInts("{")).toThrow(SyntaxError);
  });

  it("nesting too deep for the reviver is a RangeError of another kind than a long literal", () => {
    let thrown: unknown;
    try {
      parseJsonExactInts(`${"[".repeat(10_000)}12345678901234567890${"]".repeat(10_000)}`);
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(RangeError);
    expect(thrown).not.toBeInstanceOf(IntegerTooLongError);
  });
});

describe("stringifyExactInts", () => {
  it("writes a bigint as its digits, at any place, with the indentation asked", () => {
    expect(stringifyExactInts({ n: 12345678901234567890n, a: [1, -9007199254740993n] })).toBe(
      '{"n":12345678901234567890,"a":[1,-9007199254740993]}',
    );
    expect(stringifyExactInts({ n: 1n }, 1)).toBe('{\n "n": 1\n}');
  });

  it("writes a value without a bigint as JSON.stringify does, nested 3,000 levels deep too", () => {
    const deep: unknown = JSON.parse(`{"a": ${"[".repeat(3000)}1${"]".repeat(3000)}}`);
    expect(stringifyExactInts(deep)).toBe(JSON.stringify(deep));
    const odd = { s: "é\u2028", f: 1.5, u: undefined, d: new Date(0), l: [undefined] };
    expect(stringifyExactInts(odd, 2)).toBe(JSON.stringify(odd, null, 2));
  });

  it("a value JSON cannot write still throws, with or without a bigint", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic["self"] = cyclic;
    expect(() => stringifyExactInts(cyclic)).toThrow(TypeError);
    expect(() => stringifyExactInts({ n: 1n, cyclic })).toThrow(TypeError);
  });
});

describe("parseToolJson", () => {
  it("keeps the digits of an integer beyond 2^53, reads everything else as JSON.parse does", () => {
    expect(parseToolJson('{"id": 1234567890123456789, "f": 1.0, "s": "x"}')).toEqual({
      id: 1234567890123456789n,
      f: 1,
      s: "x",
    });
  });

  it("a text whose integers cannot be read exactly is read as JSON.parse reads it, with a warning", () => {
    const warn = vi.fn();
    brancherJournal(() => ({ debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() }));
    resetWarnThrottle();
    const tooLong = `[${"9".repeat(4301)}, 12345678901234567890]`;
    expect(parseToolJson(tooLong)).toEqual(JSON.parse(tooLong));
    expect(warn.mock.calls).toEqual([
      [
        "[json] tool JSON read with its long integers rounded: " +
          "IntegerTooLongError: integer literal of more than 4300 digits",
      ],
    ]);
    const deep = `${"[".repeat(3000)}12345678901234567890${"]".repeat(3000)}`;
    expect(JSON.stringify(parseToolJson(deep))).toBe(JSON.stringify(JSON.parse(deep)));
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("a text that is not JSON throws a SyntaxError", () => {
    expect(() => parseToolJson("{")).toThrow(SyntaxError);
    expect(() => parseToolJson('{"a": NaN}')).toThrow(SyntaxError);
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

  it("reads like JSON.parse in plain JS values: an unsafe integer is rounded and 1.0 becomes 1", () => {
    expect(parseStoredJson("[9007199254740993, 1.0, 12345678901234567890]")).toEqual([
      9007199254740992, 1, 12345678901234567000,
    ]);
    expect(parseStoredJson("[9007199254740993, NaN]")).toEqual([9007199254740992, null]);
  });

  it("with an exact reader: an integer beyond 2^53 is a bigint, also after the NaN retry; a RangeError of the reader is thrown", () => {
    expect(parseStoredJson("[12345678901234567890, NaN]", parseJsonLongInts)).toEqual([
      12345678901234567890n,
      null,
    ]);
    for (const text of [`[${"9".repeat(4301)}]`, `[${"9".repeat(4301)}, NaN]`]) {
      expect(() => parseStoredJson(text, parseJsonLongInts)).toThrow(RangeError);
    }
    expect(() => parseStoredJson("[NaN, x]", parseJsonLongInts)).toThrow(SyntaxError);
  });

  it("stays linear on a large unterminated string full of escapes", () => {
    const body = '\\"'.repeat(500_000);
    for (const text of [
      `{"a": "${body}`,
      `{"a": NaN, "b": "${body}`,
      `"${body}\\`,
      `{"a": ${'"\\'.repeat(500_000)}`,
    ]) {
      expect(() => parseStoredJson(text)).toThrow(SyntaxError);
    }
    expect(() => parseStoredJson(`[${"NaN,".repeat(200_000)}`)).toThrow(SyntaxError);
  });

  it("rethrows the original error when the text is not repaired by the retry", () => {
    expect(() => parseStoredJson("{")).toThrow(SyntaxError);
    expect(() => parseStoredJson("{'a': 1}")).toThrow(SyntaxError);
    expect(() => parseStoredJson('{"a": NaNx}')).toThrow(SyntaxError);
    expect(() => parseStoredJson('{"a": NaN,}')).toThrow(SyntaxError);
  });
});

describe("parseJsonNonFinite", () => {
  it("reads JSON as JSON.parse does (1.0 as 1)", () => {
    expect(parseJsonNonFinite('{"a": 1.0, "b": [true, null], "c": "é"}')).toEqual({
      a: 1,
      b: [true, null],
      c: "é",
    });
  });

  it("reads the bare NaN, Infinity and -Infinity of a value as those numbers", () => {
    expect(parseJsonNonFinite('{"a": NaN, "b": [Infinity, -Infinity], "c": {"d": NaN}}')).toEqual({
      a: Number.NaN,
      b: [Infinity, -Infinity],
      c: { d: Number.NaN },
    });
  });

  it("never touches a string: the text NaN, its marker or an escaped spelling stay text", () => {
    expect(
      parseJsonNonFinite('{"s": "NaN", "t": "non-finite:NaN", "u": "\\u006eon-finite:Infinity", "a": NaN}'),
    ).toEqual({ s: "NaN", t: "non-finite:NaN", u: "non-finite:Infinity", a: Number.NaN });
    expect(parseJsonNonFinite('{"u": "\\u006eon-finite:NaN", "a": Infinity}')).toEqual({
      u: "non-finite:NaN",
      a: Infinity,
    });
  });

  it.each([
    "{NaN: 1}",
    "{Infinity : 1}",
    "[-NaN]",
    "[infinity]",
    "[1, NaN,]",
    '{"a": NaN,}',
    "[NaN] x",
    "[01, NaN]",
  ])("refuses %s with the SyntaxError of JSON.parse", (text) => {
    let first: unknown;
    try {
      JSON.parse(text);
    } catch (e) {
      first = e;
    }
    expect(() => parseJsonNonFinite(text)).toThrow(SyntaxError);
    expect(() => parseJsonNonFinite(text)).toThrow((first as Error).message);
  });
});
