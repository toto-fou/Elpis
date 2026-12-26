// SPDX-License-Identifier: MIT
/** packages/office/test/text/text.test.ts — languages, numbers and widths: what every file of the three formats relies on. */
import { describe, expect, it } from "vitest";

import { Notes, rename, spread } from "../../src/input/fields";
import { chooseLanguage, detectLanguage, labels } from "../../src/text/language";
import { fitSize, textWidth, wrapText } from "../../src/text/measure";
import { formatCode, numberStyle, shareStyle, shortDay, writeNumber } from "../../src/text/number";
import { dateCode, groupSign, readColumn, readDate, readFormat, readQuantity } from "../../src/text/quantity";
import { replaceAcross, unfinishedIn } from "../../src/text/replace";

const NBSP = "\u00a0";

describe("language", () => {
  it.each([
    ["Le chiffre d'affaires progresse dans toutes les régions", "fr-FR"],
    ["Revenue is up in all regions and the margin holds", "en-US"],
    ["Der Umsatz steigt und die Marge ist stabil", "de-DE"],
    ["Las ventas crecen en todas las regiones", "es-ES"],
    ["Il fatturato cresce in tutte le regioni della penisola", "it-IT"],
    ["Synthèse", "fr-FR"],
    ["KPI 2026", null],
    ["Name | Amount: José Núñez, Zoë Müller, Renée Dupré", "en-US"],
  ])("detects that of %j", (text, language) => {
    expect(detectLanguage(text)).toBe(language);
  });

  it("prefers the one asked, and tells when it is not understood", () => {
    const notes = new Notes();
    expect(chooseLanguage("French", notes, "the text")).toBe("fr-FR");
    expect(notes.fixes).toEqual([]);
    expect(chooseLanguage("klingon", notes, "the text of this file")).toBe("en-US");
    expect(notes.fixes).toHaveLength(1);
    expect(labels("de-AT").page).toBe("Seite");
  });
});

describe("numbers written", () => {
  it.each([
    [[1_234_567], "€", "fr-FR", `1,2${NBSP}M€`],
    [[1_234_567], "$", "en-US", "$1.2M"],
    [[1530, 1440], "k€", "fr-FR", `1${NBSP}530`],
    [[12.5, 8.25], "%", "fr-FR", `12,50${NBSP}%`],
    [[0.004, 0.002], "", "en-US", "0.004"],
    [[2_400_000_000], "€", "de-DE", `2,4${NBSP}Mrd.${NBSP}€`],
  ])("shortens %j (%s, %s)", (values, unit, language, wanted) => {
    expect(writeNumber(values[0] ?? 0, numberStyle(values, unit, language), language)).toBe(wanted);
  });

  it("gives Office the same look as a format code", () => {
    expect(formatCode(numberStyle([1_234_567], "€", "fr-FR"), "fr-FR")).toBe(`[$-40C]#,##0.0,,"${NBSP}M€"`);
    expect(formatCode(shareStyle([0.392], "en-US"), "en-US")).toBe("0.0%");
    expect(shortDay(46_023, "fr-FR", true)).toBe("janv. 26");
  });
});

describe("numbers read", () => {
  const read = (text: string, language: string): number | undefined =>
    readQuantity(text, groupSign([text], language))?.value;
  it.each([
    ["1,200", "en-US", 1200],
    ["1,200", "fr-FR", 1.2],
    ["$1,200", "fr-FR", 1200],
    ["1.200 €", "de-DE", 1200],
    ["1.200", "en-US", 1.2],
    ["0,125", "en-US", 0.125],
    ["1,234,567.8", "fr-FR", 1_234_567.8],
    ["1.234.567,8", "en-US", 1_234_567.8],
    ["1 234,5 k€", "fr-FR", 1234.5],
    ["12,5 %", "fr-FR", 0.125],
    ["(1 200)", "fr-FR", -1200],
    ["−3", "en-US", -3],
  ])("%s in %s", (text, language, wanted) => {
    expect(read(text, language)).toBeCloseTo(wanted, 9);
  });

  it("settles 1,200 by the numbers around it", () => {
    expect(groupSign(["1,200", "12.5"], "fr-FR")).toBe(",");
    expect(groupSign(["1.200", "12,5"], "en-US")).toBe(".");
  });

  it.each([
    "2 1",
    "31 12 2025",
    "192.168.100.101",
    "+33612345678",
    "1,200,5",
    "00123",
    "12 apples",
    "1e5",
    "2026-01-02",
    "+33 6 12 34 56 78 90 12 34",
    "",
  ])("leaves %j a text", (text) => {
    expect(read(text, "en-US")).toBeUndefined();
  });

  it("reads days in the usual order, unless only the other is possible", () => {
    expect(readDate("03/04/2026", false)).toBe(46_115);
    expect(readDate("03/04/2026", true)).toBe(46_085);
    expect(readDate("31/01/2026", true)).toBe(46_053);
    expect(readDate("31/02/2026", false)).toBeNull();
    expect(readDate("2026-01-01 25:99", false)).toBeNull();
    expect(dateCode("en-GB")).toBe("dd/mm/yyyy");
  });

  it("counts the days of 1900 as Excel does", () => {
    expect(["1900-01-01", "1900-02-28", "1900-03-01"].map((day) => readDate(day, true))).toEqual([1, 59, 61]);
    expect(shortDay(1, "en-US")).toBe("Jan 1");
  });

  it("does not stall on a cell of spaces", () => {
    const start = performance.now();
    expect(readQuantity(`1${" ".repeat(32_000)}x`, "")).toBeNull();
    expect(performance.now() - start).toBeLessThan(500);
  });

  it("shows years as they are, and the decimals of a cost per year", () => {
    expect(readColumn("Year", [2025, 2026], "en-US").code).toBe("0");
    expect(readColumn("Cost per year", [1250.75, 0.5], "en-US").code).toBe("#,##0.00");
    expect(readColumn("Cost per year", [1250, 90_000], "en-US").code).toBe("#,##0");
  });
});

describe("formats asked", () => {
  it.each([
    ["0.00%", "percent", "0.00%"],
    ["#,##0.00 €", "number", "#,##0.00 €"],
    ["[Red]0", "number", "[Red]0"],
    ['0.00 "USD"', "number", '0.00 "USD"'],
    ["0.00E+00", "number", "0.00E+00"],
    ["0,0 %", "percent", "0.0 %"],
    ["# ##0,00 kg", "number", '#,##0.00 "kg"'],
    ["jj/mm/aaaa", "date", "dd/mm/yyyy"],
    ["[h]:mm", "date", "[h]:mm"],
    ["d mmm yy", "date", "[$-40C]d mmm yy"],
  ])("%s is a %s", (given, kind, code) => {
    expect(readFormat(given, "fr-FR")).toMatchObject({ kind, code });
  });

  it("tells a code it had to translate", () => {
    expect(readFormat("0,0 %", "fr-FR")?.note).toBe("format '0,0 %' read as '0.0 %'");
    expect(readFormat("d mmm yy", "fr-FR")?.note).toBeUndefined();
  });

  it.each(["2 dec", "red", "mid", "dollar", `${"m".repeat(60)}!d`])("%s is none", (given) => {
    expect(readFormat(given, "en-US")).toBeNull();
  });
});

describe("what a model sends", () => {
  it("keeps the value that is given, and tells the one left out", () => {
    const names = { replace: ["new", "with"] };
    const notes = new Notes();
    expect(rename({ new: "2026", replace: null }, names, notes)).toEqual({ replace: "2026" });
    expect(rename({ new: "a", with: "b" }, names, notes)).toEqual({ replace: "a" });
    expect(notes.warnings).toEqual(["'with' is another name of 'replace', which is given: it is ignored"]);
  });

  it("reads a span of numbers, and leaves one that makes no sense", () => {
    expect(spread("2-4")).toEqual([2, 3, 4]);
    expect([spread("10-5"), spread("1-99999999999")]).toEqual([["10-5"], ["1-99999999999"]]);
  });

  it("finds what is left to write, accents and all", () => {
    expect(unfinishedIn("Section à compléter. Erreur\u00a0! Signet non défini.")).toEqual([
      "à compléter",
      "Erreur\u00a0! Signet non défini.",
    ]);
    const long = "words that say what is to be written here, at some length, by someone";
    expect(unfinishedIn(`[Describe ${long}]`)).toHaveLength(1);
    expect(unfinishedIn(`[chart bar | ${long}]`)).toEqual([]);
  });
});

describe("widths", () => {
  it("wraps a text within its box, cutting a word longer than the line", () => {
    const face = { size: 12 };
    const lines = wrapText("The quarterly review of all regions", 80, face);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.every((line) => textWidth(line, face) <= 80)).toBe(true);
    expect(wrapText("x".repeat(60), 80, face).every((line) => textWidth(line, face) <= 80)).toBe(true);
  });

  it("finds the largest size that fits, and the smallest when none does", () => {
    expect(fitSize([32, 28, 24], 50, (size) => size * 2)).toBe(24);
    expect(fitSize([32, 28, 24], 56, (size) => size * 2)).toBe(28);
    expect(fitSize([32, 28, 24], 10, (size) => size * 2)).toBe(24);
  });
});

it("keeps the look of each piece it replaces words in", () => {
  const replaced = (texts: string[], find: string, by: string): string[] => {
    const pieces = texts.map((text) => ({ text }));
    expect(replaceAcross(pieces, new RegExp(find, "gu"), () => by)).toBe(1);
    return pieces.map(({ text }) => text);
  };
  const due = ["Due: ", "1 000 €", " before ", "31 March", "."];
  expect(replaced(due, "1 000 € before 31 March", "2 500 € before 30 April")).toEqual([
    "Due: ",
    "2 500 €",
    " before ",
    "30 April",
    ".",
  ]);
  expect(replaced(["a ", "b", " c"], "a b", "x")).toEqual(["x", "", " c"]);
  expect(replaced(["a ", "b"], "a b", "a new b")).toEqual(["a new ", "b"]);
  expect(replaced(["one two"], "two", "2")).toEqual(["one 2"]);
});
