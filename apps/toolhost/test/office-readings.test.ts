// SPDX-License-Identifier: MIT
/** apps/toolhost/test/office-readings.test.ts — the Office preview's readings that carry no document: the manifest read part by part (and handed to its writers untouched), the plain forms of whole numbers in a document's XML, and every key the readers use being in the manifest schema. */
import { brancherJournal } from "@elpis/common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { parseManifest } from "../src/office/manifest-schema";
import { decimalNumber, wholeNumber } from "../src/office/ooxml-numbers";
import { Format, formatValue, splitRef } from "../src/office/xlsx";

const warnings: string[] = [];
let tick = 0;
beforeEach(() => {
  warnings.length = 0;
  vi.spyOn(Date, "now").mockImplementation(() => 1_700_000_000_000 + ++tick * 3_600_000);
  brancherJournal(() => ({
    debug: () => undefined,
    info: () => undefined,
    warn: (...a: unknown[]) => void warnings.push(a.join(" ")),
    error: () => undefined,
  }));
});
afterEach(() => {
  brancherJournal(null);
  vi.restoreAllMocks();
});

const sheet = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  name: "S",
  hidden: false,
  rows: 12,
  cols: 4,
  chunks: 2,
  complete: true,
  truncated: false,
  widths: [6],
  ...over,
});
const manifest = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  v: 1,
  key: "k".repeat(40),
  rel: "docs/a.xlsx",
  kind: "xlsx",
  size: 10,
  mtime: 1.5,
  pages: { count: 3, truncated: true, partial: true, rev: 4 },
  grid: { chunk: 200, sheets: [sheet(), sheet({ complete: false, rows: 7 })], truncated: false },
  grid_src: [
    { member: "xl/worksheets/sheet1.xml", date1904: false, no_dim: false },
    { member: "xl/worksheets/sheet2.xml", date1904: true, no_dim: true },
  ],
  ...over,
});

describe("the manifest is read part by part", () => {
  it("every key the readers use is in the schema: a manifest with each field set to a non-default value gives it back", () => {
    const raw = manifest();
    const m = parseManifest(raw);
    expect(m?.key).toBe("k".repeat(40));
    expect(m?.rel).toBe("docs/a.xlsx");
    expect([m?.pages?.rev, m?.pages?.partial, m?.pages?.truncated]).toEqual([4, true, true]);
    expect(m?.sheets?.map((s) => [s?.rows, s?.cols, s?.chunks, s?.complete])).toEqual([
      [12, 4, 2, true],
      [7, 4, 2, false],
    ]);
    expect(m?.sources).toEqual([
      { member: "xl/worksheets/sheet1.xml", date1904: false, no_dim: false },
      { member: "xl/worksheets/sheet2.xml", date1904: true, no_dim: true },
    ]);
  });

  it("the writers get the objects of the manifest itself, never a copy, and the manifest is not changed", () => {
    const raw = manifest();
    const before = JSON.stringify(raw);
    const m = parseManifest(raw);
    expect(m?.raw).toBe(raw);
    const grid = raw["grid"] as { sheets: unknown[] };
    expect(m?.sheets?.[1]?.raw).toBe(grid.sheets[1]);
    expect(m?.pages?.raw).toBe(raw["pages"]);
    expect(JSON.stringify(raw)).toBe(before);
    expect(warnings).toEqual([]);
  });

  it("a manifest without text for its key or its document is not a manifest", () => {
    for (const over of [{ key: undefined }, { key: 5 }, { rel: undefined }, { rel: null }, { rel: ["x"] }])
      expect(parseManifest(manifest(over))).toBeNull();
    expect(warnings.length).toBeGreaterThan(0);
  });

  it("a part that does not fit is left out alone, with one warning naming it", () => {
    const m = parseManifest(manifest({ pages: { count: 3, rev: "4" } }));
    expect(m?.pages).toBeNull();
    expect(m?.sheets).toHaveLength(2);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("pages");
    expect(warnings[0]).toContain("rev");
  });

  it("a sheet that does not fit is left out alone and keeps its place", () => {
    const raw = manifest({
      grid: {
        sheets: [sheet(), { rows: "x" }, null, sheet({ complete: "yes" }), sheet({ rows: 1.5 }), sheet()],
      },
      grid_src: [
        { member: "a", date1904: false, no_dim: false },
        { member: "b" },
        "c",
        { member: "d", date1904: false, no_dim: false },
      ],
    });
    const m = parseManifest(raw);
    expect(m?.sheets?.map((s) => s !== null)).toEqual([true, false, false, false, false, true]);
    expect(m?.sources.map((s) => s?.member ?? null)).toEqual(["a", null, null, "d"]);
    expect(warnings.every((w) => !w.includes("yes") && !w.includes("1.5"))).toBe(true);
  });

  it("no pages and no grid are absent, not wrong; a grid that is not a list of sheets is left out", () => {
    for (const over of [
      { pages: undefined, grid: undefined },
      { pages: null, grid: null },
      { pages: {}, grid: {} },
    ]) {
      const m = parseManifest(manifest(over));
      expect([m?.pages, m?.sheets]).toEqual([null, null]);
    }
    expect(warnings).toEqual([]);
    for (const grid of [{ sheets: "x" }, { chunk: 200 }, [1], "x", 3])
      expect(parseManifest(manifest({ grid }))?.sheets).toBeNull();
  });

  it("10,000 arbitrary manifests: a view or null, never a throw, the input untouched, no value in a warning", () => {
    let a = 5;
    const rnd = (): number => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)] as T;
    const secret = "SECRET-VALUE";
    const leaf = (): unknown =>
      pick([
        null,
        undefined,
        0,
        1,
        -2,
        2.5,
        1e30,
        secret,
        "",
        true,
        false,
        [],
        [secret],
        {},
        { member: secret },
      ]);
    for (let i = 0; i < 10_000; i++) {
      const raw: Record<string, unknown> = {
        key: rnd() < 0.8 ? "k" : leaf(),
        rel: rnd() < 0.8 ? "r" : leaf(),
        pages: rnd() < 0.5 ? leaf() : { rev: leaf(), partial: leaf(), truncated: leaf(), count: leaf() },
        grid: rnd() < 0.5 ? leaf() : { sheets: [leaf(), sheet({ rows: leaf(), complete: leaf() }), sheet()] },
        grid_src: rnd() < 0.5 ? leaf() : [leaf(), { member: leaf(), date1904: leaf(), no_dim: leaf() }],
      };
      const before = JSON.stringify(raw);
      const m = parseManifest(raw);
      expect(JSON.stringify(raw)).toBe(before);
      if (m !== null) {
        expect(typeof m.key).toBe("string");
        expect(typeof m.rel).toBe("string");
        for (const s of m.sheets ?? []) if (s !== null) expect(Number.isInteger(s.rows)).toBe(true);
      }
    }
    expect(warnings.join("\n")).not.toContain(secret);
  });
});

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
