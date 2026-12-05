// SPDX-License-Identifier: MIT
/** packages/common/test/decimal-json.test.ts — a decimal keeps its spelling as text and in JSON (`1.0`, never `1`). */
import { describe, expect, it } from "vitest";

import { DecimalJson } from "../src";

describe("DecimalJson", () => {
  it.each([
    [1, "1.0", "1.0"],
    [-0, "-0.0", "-0.0"],
    [2.5, "2.5", "2.5"],
    [1e16, "1e+16", "1e+16"],
    [1e-5, "1e-05", "1e-05"],
    [123456789.125, "123456789.125", "123456789.125"],
    [NaN, "nan", "null"],
    [Infinity, "inf", "null"],
    [-Infinity, "-inf", "null"],
  ])("%d: text %s, JSON %s", (x, text, json) => {
    const d = new DecimalJson(x);
    expect([String(d), JSON.stringify(d), d.valeur]).toEqual([text, json, x]);
  });

  it("keeps its spelling inside the JSON of a container", () => {
    expect(JSON.stringify({ a: [new DecimalJson(3), new DecimalJson(NaN)], b: 3 })).toBe(
      '{"a":[3.0,null],"b":3}',
    );
  });
});
