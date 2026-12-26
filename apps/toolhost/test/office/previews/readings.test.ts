// SPDX-License-Identifier: MIT
/** apps/toolhost/test/office/previews/readings.test.ts — the forms a number of a document's XML may take, and what a cell shows of them. */
import { describe, expect, it } from "vitest";

import { decimalNumber, wholeNumber } from "../../../src/office/ooxml-numbers";
import { Format, formatValue, splitRef } from "../../../src/office/xlsx";

describe("whole numbers in a document's XML", () => {
  it.each([
    ["12", 12],
    [" 12 ", 12],
    ["+5", 5],
    ["-3", -3],
    ["007", 7],
    ["0", 0],
    ["1_000", null],
    ["١٢", null],
    ["12.0", null],
    ["1e3", null],
    ["0x10", null],
    ["12abc", null],
    ["", null],
    [" ", null],
    ["9".repeat(400), null],
    ["9007199254740993", null],
    ["\ufeff12", 12],
    ["\u008512", null],
  ])("whole number %j", (text, expected) => {
    expect(wholeNumber(text)).toBe(expected);
  });
});

describe("decimal numbers in a cell", () => {
  it.each([
    ["12", 12],
    ["-0.5", -0.5],
    [".5", 0.5],
    ["5.", 5],
    ["1e3", 1000],
    ["1E-2", 0.01],
    [" 7 ", 7],
    ["1_0", null],
    ["nan", null],
    ["inf", null],
    ["-Infinity", null],
    ["0x10", null],
    ["1,5", null],
    ["", null],
    ["١٢", null],
    ["9".repeat(400), null],
    ["\ufeff7", 7],
    ["\u00857", null],
  ])("decimal number %j", (text, expected) => {
    expect(decimalNumber(text)).toBe(expected);
  });

  it("a cell whose value is no number, or cannot be shown, gives its raw text and never a failure", () => {
    for (const raw of ["nan", "inf", "-Infinity", "1_000", "abc", "", "1e308", "-1e308"])
      for (const code of ["General", "0.00", "yyyy-mm-dd", "[h]:mm:ss", "0%"])
        expect(typeof formatValue(raw, null, new Format(code)), `${raw} ${code}`).toBe("string");
    expect(formatValue("nan", null, new Format("General"))).toBe("nan");
    expect(formatValue("1e308", null, new Format("[h]:mm:ss"))).toBe("1e308");
  });

  it("a cell reference with a row that is not ASCII digits has row 0", () => {
    expect(splitRef("A\u0661")).toEqual([0, 0]);
    expect(splitRef("B7")).toEqual([1, 7]);
  });
});
