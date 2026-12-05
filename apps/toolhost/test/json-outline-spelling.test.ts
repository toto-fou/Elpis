// SPDX-License-Identifier: MIT
/** apps/toolhost/test/json-outline-spelling.test.ts — the JSON outline spells booleans, null and numbers as JSON does, never as Python. */
import { describe, expect, it } from "vitest";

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

  it("tells an integer literal from a decimal one, an integer beyond 2^53 or of 4,301 digits with all its digits", () => {
    const r = outlineJson(
      `{"z": -0, "zf": -0.0, "e": 1E2, "big": 12345678901234567890, "huge": ${"9".repeat(4301)}}`,
    );
    expect(r.map((e) => [e["name"], e["type"]])).toEqual([
      ["z", "int (0)"],
      ["zf", "float (0)"],
      ["e", "float (100)"],
      ["big", "int (12345678901234567890)"],
      ["huge", `int (${"9".repeat(4301)})`],
    ]);
  });

  it("a file that is not JSON is one error item: the reader's text and the line it names, else line 1", () => {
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
