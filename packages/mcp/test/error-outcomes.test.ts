// SPDX-License-Identifier: MIT
/** packages/mcp/test/error-outcomes.test.ts — the pair list of a server entry that is neither a list nor text nor an object is refused with a sentence. */
import "./environnement";

import { describe, expect, it } from "vitest";

import { sanitizePairs } from "../src";

describe("sanitizePairs on a value that is not a list", () => {
  it("refuses a number or a boolean, in lenient and strict mode", () => {
    expect(() => sanitizePairs(5, "env")).toThrow("a list of pairs is expected, got number");
    expect(() => sanitizePairs(true, "headers", true)).toThrow("a list of pairs is expected, got boolean");
  });

  it("reads absent, empty and text as no pairs", () => {
    expect(sanitizePairs(undefined, "env")).toEqual([]);
    expect(sanitizePairs("", "env")).toEqual([]);
    expect(sanitizePairs("x", "env")).toEqual([]);
  });
});
