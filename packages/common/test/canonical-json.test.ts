// SPDX-License-Identifier: MIT
/** packages/common/test/canonical-json.test.ts — expected bytes are literals captured from the previous serializer. */
import { describe, expect, it } from "vitest";
import { canonicalJson, floatLiteral, suffixSignatureJson } from "../src";
import { compareCodePoints } from "../src/canonical-json";

describe("canonicalJson", () => {
  it("sorts keys by code point, not by UTF-16 unit", () => {
    const value = { é: 1, z: 2, "\u{1F600}": 3, "￿": 4, a: 5, "": 6, "": 7, B: 8 };
    expect(canonicalJson(value)).toBe('{"":7,"B":8,"a":5,"z":2,"é":1,"":6,"￿":4,"\u{1F600}":3}');
  });

  it("escapes quotes, backslashes and control characters, keeps DEL, U+2028 and U+2029 verbatim", () => {
    const value = { q: 'a"b', b: "c\\d", c: "\u0001\u001f\u007f", d: "x y z", e: "t\tn\nr\rb\bf\f" };
    expect(canonicalJson(value)).toBe(
      '{"b":"c\\\\d","c":"\\u0001\\u001f\u007f","d":"x y z","e":"t\\tn\\nr\\rb\\bf\\f","q":"a\\"b"}',
    );
  });

  it("writes nested structures and empty containers", () => {
    expect(
      canonicalJson({ b: [1, { y: [], x: {} }, [null, true, false]], a: { c: { b: 1, a: [[]] } } }),
    ).toBe('{"a":{"c":{"a":[[]],"b":1}},"b":[1,{"x":{},"y":[]},[null,true,false]]}');
    expect(canonicalJson({})).toBe("{}");
    expect(canonicalJson([])).toBe("[]");
    expect(canonicalJson('é\u{1F600}"')).toBe('"é\u{1F600}\\""');
  });

  it("writes an audit details object and a network config as before", () => {
    expect(canonicalJson({ b: "é", a: 1764000000.123, list: [1, "x"], 'k"ey': null })).toBe(
      '{"a":1764000000.123,"b":"é","k\\"ey":null,"list":[1,"x"]}',
    );
    expect(
      canonicalJson({
        mode: "allowlist_ip",
        ips: ["10.0.0.1"],
        domains: ["example.com"],
        ports: [22, 443],
        dns: ["1.1.1.1"],
        blocks: ["lan", "metadata"],
      }),
    ).toBe(
      '{"blocks":["lan","metadata"],"dns":["1.1.1.1"],"domains":["example.com"],"ips":["10.0.0.1"],"mode":"allowlist_ip","ports":[22,443]}',
    );
  });

  it("writes integral numbers as integer digits, never an exponent or -0", () => {
    expect(
      canonicalJson([0, -0, 1, -1, 9007199254740991, 9007199254740992, 1e21, 1e16, 2 ** 70, -123456789012]),
    ).toBe(
      "[0,0,1,-1,9007199254740991,9007199254740992,1000000000000000000000,10000000000000000,1180591620717411303424,-123456789012]",
    );
  });

  it("writes fractions with Python's repr spelling (two-digit exponent, decimals down to 1e-4)", () => {
    expect(
      canonicalJson([0.1, 1e-7, 1e-5, 0.0001, 1.5, 123456789.125, 1764000000.123, 5e-324, -2.5e-10]),
    ).toBe("[0.1,1e-07,1e-05,0.0001,1.5,123456789.125,1764000000.123,5e-324,-2.5e-10]");
    expect(canonicalJson(0.30000000000000004)).toBe("0.30000000000000004");
  });

  it("refuses non-finite numbers and lone surrogates, in values and in keys", () => {
    for (const bad of [
      Number.NaN,
      Infinity,
      -Infinity,
      [1, Number.NaN],
      { a: Infinity },
      "a\ud800b",
      { "\udc00": 1 },
    ]) {
      expect(() => canonicalJson(bad)).toThrow(RangeError);
    }
  });

  it("skips undefined object members, writes null in arrays, refuses cycles and an unwritable root", () => {
    expect(canonicalJson({ a: undefined, b: [undefined, () => 1], c: 1 })).toBe('{"b":[null,null],"c":1}');
    const loop: Record<string, unknown> = {};
    loop["self"] = loop;
    expect(() => canonicalJson(loop)).toThrow(TypeError);
    expect(() => canonicalJson(undefined)).toThrow(TypeError);
  });

  it("writes a bigint as its digits and honours toJSON", () => {
    expect(canonicalJson({ n: 1764000000123456789n, d: new Date(0) })).toBe(
      '{"d":"1970-01-01T00:00:00.000Z","n":1764000000123456789}',
    );
  });
});

/** What the old `FlottantPy` wrapper hands to the writer: `toJSON` returning a raw JSON number text. */
function floatWrapper(text: string): { toJSON: () => unknown } {
  const rawJSON: unknown = Reflect.get(JSON, "rawJSON");
  if (typeof rawJSON !== "function") throw new TypeError("JSON.rawJSON is unavailable");
  return { toJSON: () => rawJSON(text) as unknown };
}

function nested(depth: number, wrap: (inner: unknown) => unknown): unknown {
  let value: unknown = 1;
  for (let i = 0; i < depth; i++) value = wrap(value);
  return value;
}

describe("depth and float wrappers", () => {
  it("writes 20,000 nested arrays and objects without overflowing the stack", () => {
    const arrays = nested(20_000, (v) => [v]);
    expect(canonicalJson(arrays)).toBe(`${"[".repeat(20_000)}1${"]".repeat(20_000)}`);
    expect(suffixSignatureJson(arrays)).toBe(`${"[".repeat(20_000)}1${"]".repeat(20_000)}`);
    const objects = nested(20_000, (v) => ({ k: v }));
    expect(canonicalJson(objects)).toBe(`${'{"k":'.repeat(20_000)}1${"}".repeat(20_000)}`);
    expect(suffixSignatureJson(objects)).toBe(`${'{"k": '.repeat(20_000)}1${"}".repeat(20_000)}`);
  });

  it("still detects a cycle deep in the structure", () => {
    const inner: unknown[] = [];
    const outer = [[[inner]]];
    inner.push(outer);
    expect(() => canonicalJson(outer)).toThrow(TypeError);
  });

  it("writes a float-spelled integer wrapper as 1.0, like the old writer", () => {
    expect(canonicalJson({ a: floatWrapper("1.0"), b: [floatWrapper("2.50")] })).toBe('{"a":1.0,"b":[2.50]}');
    expect(suffixSignatureJson({ a: floatWrapper("1.0") })).toBe('{"a": 1.0}');
  });

  it("signs a list-of-parts content with non-ASCII and a float exactly as before", () => {
    const parts = [
      { type: "text", text: "h\u00e9llo \u4e16\u754c \u{1F600}", w: 1.5, h: floatWrapper("2.0") },
    ];
    expect(suffixSignatureJson(parts)).toBe(
      '[{"h": 2.0, "text": "h\u00e9llo \u4e16\u754c \u{1F600}", "type": "text", "w": 1.5}]',
    );
  });
});

describe("floatLiteral", () => {
  it("writes a float literal: integral values with .0, zero with its sign, the exponent from 1e16 and below 1e-4", () => {
    const cases: [number, string][] = [
      [1, "1.0"],
      [0, "0.0"],
      [-0, "-0.0"],
      [1759780000, "1759780000.0"],
      [9999999999999998, "9999999999999998.0"],
      [1e16, "1e+16"],
      [1.2345678901234567e19, "1.2345678901234567e+19"],
      [0.0001, "0.0001"],
      [1e-5, "1e-05"],
      [-1.5, "-1.5"],
    ];
    for (const [x, expected] of cases) expect(floatLiteral(x), String(x)).toBe(expected);
  });
});

describe("compareCodePoints", () => {
  it("orders by code point: a character above U+FFFF after U+E000", () => {
    expect(["\u{1F600}", "\uE000", "a"].sort(compareCodePoints)).toEqual(["a", "\uE000", "\u{1F600}"]);
    expect(compareCodePoints("ab", "a")).toBeGreaterThan(0);
    expect(compareCodePoints("a", "a")).toBe(0);
  });
});

describe("suffixSignatureJson", () => {
  it("uses the default separators with sorted keys and verbatim non-ASCII", () => {
    expect(
      suffixSignatureJson([
        { type: "text", text: "héllo \u{1F600}" },
        { type: "image", n: 1 },
      ]),
    ).toBe('[{"text": "héllo \u{1F600}", "type": "text"}, {"n": 1, "type": "image"}]');
    expect(suffixSignatureJson({ é: 1, z: 2, "\u{1F600}": 3, "": 6 })).toBe(
      '{"z": 2, "é": 1, "": 6, "\u{1F600}": 3}',
    );
    expect(suffixSignatureJson('é\u{1F600}"')).toBe('"é\u{1F600}\\""');
    expect(suffixSignatureJson({})).toBe("{}");
    expect(suffixSignatureJson([])).toBe("[]");
  });

  it("nests like the compact form with the other separators", () => {
    expect(
      suffixSignatureJson({ b: [1, { y: [], x: {} }, [null, true, false]], a: { c: { b: 1, a: [[]] } } }),
    ).toBe('{"a": {"c": {"a": [[]], "b": 1}}, "b": [1, {"x": {}, "y": []}, [null, true, false]]}');
  });

  it("keeps writing a lone surrogate and NaN as the old writer did", () => {
    expect(suffixSignatureJson("a\ud800b\u0001")).toBe('"a\ud800b\\u0001"');
    expect(suffixSignatureJson({ k: "\udc00" })).toBe('{"k": "\udc00"}');
    expect(suffixSignatureJson([Number.NaN, Infinity, -Infinity, 1])).toBe("[NaN, Infinity, -Infinity, 1]");
  });

  it("writes numbers like canonicalJson", () => {
    expect(suffixSignatureJson([0, -0, 2 ** 70, 1e-7, 0.1])).toBe(
      "[0, 0, 1180591620717411303424, 1e-07, 0.1]",
    );
  });
});
