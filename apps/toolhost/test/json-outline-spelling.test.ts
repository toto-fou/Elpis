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
});
