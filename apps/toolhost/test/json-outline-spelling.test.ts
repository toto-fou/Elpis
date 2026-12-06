// SPDX-License-Identifier: MIT
/** apps/toolhost/test/json-outline-spelling.test.ts — the JSON outline: values spelled as JSON does (never as Python) and bounded, nesting bounded, a syntax error's line only when certain. */
import { describe, expect, it } from "vitest";

import { outline } from "../src/mcp/fs/code";
import { outlineJson } from "../src/mcp/fs/code/autres";

describe("outline of a JSON file: spelling of the values", () => {
  it("prints true, false, null and numbers as JSON.stringify writes them", () => {
    const r = outlineJson('{"t": true, "f": false, "n": null, "big": 1e16, "one": 1.0, "x": 1.5, "i": 7}');
    expect(r.map((e) => [e["name"], e["type"]])).toEqual([
      ["t", "bool (true)"],
      ["f", "bool (false)"],
      ["n", "null"],
      ["big", "float (10000000000000000)"],
      ["one", "float (1)"],
      ["x", "float (1.5)"],
      ["i", "int (7)"],
    ]);
  });

  it("prints a non-finite number as the file writes it (NaN, Infinity, -Infinity)", () => {
    const r = outlineJson('{"a": NaN, "b": Infinity, "c": -Infinity}');
    expect(r.map((e) => e["type"])).toEqual(["float (NaN)", "float (Infinity)", "float (-Infinity)"]);
  });

  it("tells an integer literal from a decimal one, an integer beyond 2^53 with all its digits, one of 4,301 digits by its start and digit count", () => {
    const r = outlineJson(
      `{"z": -0, "zf": -0.0, "e": 1E2, "big": 12345678901234567890, "huge": ${"9".repeat(4301)}}`,
    );
    expect(r.map((e) => [e["name"], e["type"]])).toEqual([
      ["z", "int (0)"],
      ["zf", "float (0)"],
      ["e", "float (100)"],
      ["big", "int (12345678901234567890)"],
      ["huge", `int (${"9".repeat(40)}…, 4301 digits)`],
    ]);
  });

  it("a file that is not JSON is one error item: the reader's text and the line it names or quotes", () => {
    expect(outlineJson('{"a": 1,\n"b" 2}')).toEqual([
      {
        kind: "error",
        name: "json_error",
        line: 2,
        message: "Expected ':' after property name in JSON at position 13 (line 2 column 5)",
      },
    ]);
    expect(outlineJson('{"a": [1, 2,]}')).toEqual([
      {
        kind: "error",
        name: "json_error",
        line: 1,
        message: 'Unexpected token \']\', "{"a": [1, 2,]}" is not valid JSON',
      },
    ]);
  });
});

describe("outline of a JSON file: bounds", () => {
  it("spells an integer literal of up to 40 characters whole, a longer one by its first 40 characters and its digit count", () => {
    const r = outline(
      `{"min": -170141183460469231731687303715884105728, "over": ${"1".repeat(41)}, "neg": -${"2".repeat(50)}}`,
      "json",
    );
    expect(r.map((e) => e["type"])).toEqual([
      "int (-170141183460469231731687303715884105728)",
      `int (${"1".repeat(40)}…, 41 digits)`,
      `int (-${"2".repeat(39)}…, 50 digits)`,
    ]);
  });

  it("outlines an integer literal of 4.9 million digits in well under a second, with a short type", () => {
    const text = `{"a": ${"9".repeat(4_900_000)}}`;
    const start = performance.now();
    const r = outline(text, "json");
    expect(performance.now() - start).toBeLessThan(1000);
    expect(r).toEqual([
      { kind: "key", name: "a", line: 1, type: `int (${"9".repeat(40)}…, 4900000 digits)` },
    ]);
  });

  it("outlines a value nested 1,000 levels deep", () => {
    expect(outline(`${"[".repeat(1000)}${"]".repeat(1000)}`, "json")).toEqual([
      { kind: "root", name: "<array>", line: 1, type: "array (1 items)" },
    ]);
  });

  it.each([1001, 3500, 10_000])(
    "a value nested %i levels deep is one error item naming the limit, never the engine's text",
    (depth) => {
      expect(outline(`{"a": ${"[".repeat(depth - 1)}${"]".repeat(depth - 1)}}`, "json")).toEqual([
        {
          kind: "error",
          name: "json_error",
          message: "Nested deeper than 1000 levels: too deep to outline.",
        },
      ]);
    },
  );
});

describe("outline of a JSON file: the line of a syntax error", () => {
  /** Lines 2 to 301 of the files below: 300 keys. */
  const KEYS = Array.from({ length: 300 }, (_, i) => `  "k${i}": ${i},`).join("\n");
  /** A JSON object whose line 302 is `last`. */
  const atLine302 = (last: string): string => `{\n${KEYS}\n${last}\n}\n`;

  it("finds a trailing comma in an array on line 302 from the source the reader quotes", () => {
    expect(outline(atLine302('  "list": [1, 2,]'), "json")).toEqual([
      {
        kind: "error",
        name: "json_error",
        line: 302,
        message: 'Unexpected token \']\', ..."t": [1, 2,]\n}\n" is not valid JSON',
      },
    ]);
  });

  it("finds Python's None on line 302 from the source the reader quotes", () => {
    expect(outline(atLine302('  "n": None'), "json")).toEqual([
      {
        kind: "error",
        name: "json_error",
        line: 302,
        message: 'Unexpected token \'N\', ..."9,\n  "n": None\n}\n" is not valid JSON',
      },
    ]);
  });

  it("puts an unexpected end of the text on the line where the text ends", () => {
    expect(outline(`{\n${KEYS}\n  "list": [1,`, "json")).toEqual([
      { kind: "error", name: "json_error", line: 302, message: "Unexpected end of JSON input" },
    ]);
  });

  it("leaves the line out when the quoted source occurs more than once in the file", () => {
    const row = "  [1, 2, 3, 4, 5, 6, 7, 8,]";
    expect(outline(`[\n${row},\n${row},\n${row}\n]\n`, "json")).toEqual([
      {
        kind: "error",
        name: "json_error",
        message: "Unexpected token ']', ...\", 6, 7, 8,],\n  [1, 2\"... is not valid JSON",
      },
    ]);
  });
});
