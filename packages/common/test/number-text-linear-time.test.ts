// SPDX-License-Identifier: MIT
/** packages/common/test/number-text-linear-time.test.ts — `decimalFromText` on a corpus of decimal forms, and linear time on long runs of digits. */
import { describe, expect, it } from "vitest";
import { decimalFromText } from "../src";

const ZEROS = "0".repeat(50_000);

describe("decimalFromText grammar", () => {
  it.each<[string, number | undefined]>([
    ["1", 1],
    ["1.", 1],
    ["1.5", 1.5],
    [".5", 0.5],
    [".", undefined],
    ["", undefined],
    ["+.5", 0.5],
    ["-5.", -5],
    ["-0", -0],
    ["00.00", 0],
    ["1.5.5", undefined],
    ["1..5", undefined],
    ["5..", undefined],
    ["1e5", 100000],
    ["1.e5", 100000],
    ["1.5E-3", 0.0015],
    [".e5", undefined],
    ["1e", undefined],
    ["1e+", undefined],
    ["1e5.", undefined],
    ["+-1", undefined],
    ["1 2", undefined],
    [" 2.5 ", 2.5],
    ["0" + "00".repeat(25_000) + "x", undefined],
    ["0" + "00".repeat(25_000) + ".", 0],
    [ZEROS + "." + ZEROS, 0],
    [ZEROS + "1e", undefined],
    ["1" + ZEROS + ".5", undefined],
  ])("%j reads as %s", (text, expected) => {
    expect(decimalFromText(text)).toBe(expected);
  });

  it("reads text past the doubles as Infinity when unbounded", () => {
    expect(decimalFromText("1" + ZEROS + ".5", { unbounded: true })).toBe(Infinity);
  });

  it.each(["0" + "00".repeat(25_000) + "x", ZEROS + "." + ZEROS + "x", "1" + ZEROS + "e" + ZEROS + "!"])(
    "refuses a 50,000-digit text in at most 50 ms (%#)",
    (text) => {
      const start = performance.now();
      expect(decimalFromText(text)).toBeUndefined();
      expect(performance.now() - start).toBeLessThanOrEqual(50);
    },
  );
});
