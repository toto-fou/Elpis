// SPDX-License-Identifier: MIT
/** packages/mcp/test/error-outcomes.test.ts — a pair list that is not a list gives no pairs. */
import "./environnement";

import { describe, expect, it } from "vitest";

import { sanitizePairs } from "../src";

describe("sanitizePairs on a value that is not a list", () => {
  it("reads a number, a boolean or an object as no pairs, in lenient and strict mode", () => {
    expect(sanitizePairs(5, "env")).toEqual([]);
    expect(sanitizePairs(true, "headers", true)).toEqual([]);
    expect(sanitizePairs({ "X-A": "v" }, "headers")).toEqual([]);
  });

  it("reads absent, empty and text as no pairs", () => {
    expect(sanitizePairs(undefined, "env")).toEqual([]);
    expect(sanitizePairs("", "env")).toEqual([]);
    expect(sanitizePairs("x", "env")).toEqual([]);
  });
});
