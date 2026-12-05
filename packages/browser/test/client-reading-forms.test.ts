// SPDX-License-Identifier: MIT
/** packages/browser/test/client-reading-forms.test.ts — what the client sends for the values the tool host hands it, one form at a time: query parameters of a GET, the wait after an action (text the model wrote), the item cap (a whole number). */
import { describe, expect, it } from "vitest";

import { clampItems, encoderParams, waitPayload } from "../src/client";

/** The query text, or the error a value that cannot be sent raises. */
function query(params: Record<string, unknown>): string {
  try {
    return encoderParams(params);
  } catch (e) {
    return `thrown ${(e as Error).name}: ${(e as Error).message}`;
  }
}

const PARAMS: [string, Record<string, unknown>, string][] = [
  ["text", { q: "a b&c=d/é~*'()!" }, "q=a+b%26c%3Dd%2F%C3%A9~%2A%27%28%29%21"],
  ["numbers", { n: 25, f: 1.5 }, "n=25&f=1.5"],
  ["boolean", { b: true }, "b=True"],
  ["null and absent", { a: null, b: undefined, c: "x" }, "c=x"],
  ["list", { l: [1, "z", null] }, "l=1&l=z"],
  ["object", { o: { k: 1 } }, "o=%7B%27k%27%3A+1%7D"],
  ["empty", {}, ""],
  [
    "lone surrogate",
    { s: "\ud800" },
    "thrown RangeError: 'utf-8' codec can't encode character: surrogates not allowed",
  ],
];

const WAITS: [string, Record<string, unknown>][] = [
  ["", {}],
  ["500", { wait_after: 500 }],
  [" 500 ", { wait_after: 500 }],
  ["+5", { wait_after: 5 }],
  ["5.0", { wait_after: "5.0" }],
  ["1_000", { wait_after: 1000 }],
  ["٥", { wait_after: 5 }],
  ["abc", { wait_after: "abc" }],
  ["0", { wait_after: 0 }],
  ["-3", { wait_after: -3 }],
];

const CLAMPS: [number, number][] = [
  [0, 1],
  [-5, 1],
  [1, 1],
  [25, 25],
  [200, 200],
  [500, 200],
  [2.9, 2],
  [Number.NaN, 25],
];

describe("what the browser client sends", () => {
  it.each(PARAMS)("query parameters: %s", (_label, params, expected) => {
    expect(query(params)).toBe(expected);
  });

  it.each(WAITS)("wait after %j", (text, expected) => {
    expect(waitPayload(text)).toEqual(expected);
  });

  it.each(CLAMPS)("item cap %d", (n, expected) => {
    expect(clampItems(n)).toBe(expected);
  });
});
