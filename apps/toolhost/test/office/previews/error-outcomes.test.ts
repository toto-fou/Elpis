// SPDX-License-Identifier: MIT
/** apps/toolhost/test/office/previews/error-outcomes.test.ts — what a spreadsheet cell shows when its number cannot be turned into an integer or a date: the refusals of the number formatters and the fallback of `formatValue`. */
import { describe, expect, it } from "vitest";

import { Format, fmtDate, fmtNumber, formatValue, microsDeJours } from "../../../src/office/xlsx";

const GENERAL = new Format("General");
const DATE = new Format("yyyy-mm-dd");
const ELAPSED = new Format("[h]:mm:ss");
const PERCENT = new Format("0.00%");

const NAN_TEXT = "cannot convert NaN to an integer";
const INF_TEXT = "cannot convert Infinity to an integer";
const DAYS_TEXT = "days must have magnitude <= 999999999";

describe("number formatters: the refusal and its text", () => {
  it("a general number that is not finite is refused with the integer-conversion text", () => {
    expect(() => fmtNumber(Number.NaN, GENERAL)).toThrow(NAN_TEXT);
    expect(() => fmtNumber(Number.POSITIVE_INFINITY, GENERAL)).toThrow(INF_TEXT);
    expect(() => fmtNumber(Number.NEGATIVE_INFINITY, GENERAL)).toThrow(
      "cannot convert -Infinity to an integer",
    );
  });

  it("a percent format prints a non-finite number instead of refusing it", () => {
    expect(fmtNumber(Number.NaN, PERCENT)).toBe("nan%");
    expect(fmtNumber(Number.POSITIVE_INFINITY, PERCENT)).toBe("inf%");
  });

  it("a day count beyond 999999999 days is refused, the limit itself is accepted", () => {
    for (const days of [1e9, 1e12, -1e9]) expect(() => microsDeJours(days)).toThrow(DAYS_TEXT);
    expect(microsDeJours(999_999_999)).toBe(86_399_999_913_600_000_000n);
    expect(() => microsDeJours(Number.NaN)).toThrow(NAN_TEXT);
    expect(() => microsDeJours(Number.POSITIVE_INFINITY)).toThrow(INF_TEXT);
  });

  it("a date format falls back to the plain number when the day count or the calendar is out of range", () => {
    expect(fmtDate(1e12, DATE, false)).toBe("1000000000000");
    expect(fmtDate(1e9, DATE, false)).toBe("1000000000");
    expect(fmtDate(1e7, DATE, false)).toBe("10000000");
  });

  it("a date format of a non-finite serial is refused: the plain-number fallback refuses it too", () => {
    expect(() => fmtDate(Number.NaN, DATE, false)).toThrow(NAN_TEXT);
    expect(() => fmtDate(Number.POSITIVE_INFINITY, DATE, false)).toThrow(INF_TEXT);
  });

  it("an elapsed-time format refuses a non-finite serial and prints a finite one", () => {
    expect(() => fmtDate(Number.NaN, ELAPSED, false)).toThrow(NAN_TEXT);
    expect(() => fmtDate(Number.POSITIVE_INFINITY, ELAPSED, false)).toThrow(INF_TEXT);
    expect(fmtDate(1.5, ELAPSED, false)).toBe("36:00:00");
  });
});

describe("formatValue: a cell text the formatters refuse is shown as written", () => {
  it("text that is not a finite decimal never reaches the formatters", () => {
    expect(formatValue("nan", null, GENERAL)).toBe("nan");
    expect(formatValue("1e999", null, GENERAL)).toBe("1e999");
    expect(formatValue("1e999", null, DATE)).toBe("1e999");
  });

  it("an elapsed format whose hours overflow shows the raw text, the percent format shows inf%", () => {
    expect(formatValue("1e308", null, ELAPSED)).toBe("1e308");
    expect(formatValue("1e308", null, PERCENT)).toBe("inf%");
  });

  it("a finite huge number prints as a number under a date format", () => {
    expect(formatValue("1e12", null, DATE)).toBe("1000000000000");
    expect(formatValue("1e9", null, DATE)).toBe("1000000000");
    expect(formatValue("1e300", null, GENERAL)).toBe("1e+300");
  });
});
