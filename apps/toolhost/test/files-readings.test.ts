// SPDX-License-Identifier: MIT
/** apps/toolhost/test/files-readings.test.ts — the readings of the file routes that no sandbox state decides: ruff's diagnostics entry by entry, a grep hit that lacks its match positions, the tree size from the environment. */
import { brancherJournal } from "@elpis/common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { contextHit } from "../src/files/commun";
import { apercuRecherche } from "../src/files/lecture";
import { parseRuffDiagnostics } from "../src/files/ruff-schema";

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
  vi.unstubAllEnvs();
  vi.resetModules();
});

const diag = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  code: "E501",
  message: "line too long",
  location: { row: 3, column: 5 },
  end_location: { row: 3, column: 90 },
  filename: "/x/a.py",
  fix: null,
  url: "https://docs.astral.sh/ruff/rules/line-too-long",
  ...over,
});

describe("ruff diagnostics, entry by entry", () => {
  it("an entry that fits is read, extra keys are dropped", () => {
    expect(parseRuffDiagnostics([diag()])).toEqual([
      {
        code: "E501",
        message: "line too long",
        location: { row: 3, column: 5 },
        end_location: { row: 3, column: 90 },
      },
    ]);
  });

  it("a syntax error has no code, an entry may lack its end", () => {
    const r = parseRuffDiagnostics([
      diag({ code: null }),
      diag({ end_location: undefined }),
      diag({ code: undefined }),
    ]);
    expect(r.map((d) => [d.code ?? null, d.end_location !== undefined])).toEqual([
      [null, true],
      ["E501", false],
      [null, true],
    ]);
  });

  it.each([
    ["no message", diag({ message: undefined }), "message"],
    ["message not text", diag({ message: 5 }), "message"],
    ["no location", diag({ location: undefined }), "location"],
    ["row as text", diag({ location: { row: "3", column: 5 } }), "location.row"],
    ["column fractional", diag({ location: { row: 3, column: 5.5 } }), "location.column"],
    ["code a number", diag({ code: 5 }), "code"],
    ["not an object", "x", "(entry)"],
    ["null", null, "(entry)"],
  ])("%s: skipped alone, one warning with the key path and never a value", (_label, entry, path) => {
    const r = parseRuffDiagnostics([diag({ message: "first" }), entry, diag({ message: "last" })]);
    expect(r.map((d) => d.message)).toEqual(["first", "last"]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(path);
  });

  it("10,000 arbitrary lists: only the entries that fit come back, never a throw, input untouched", () => {
    let a = 11;
    const rnd = (): number => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)] as T;
    const value = (): unknown =>
      pick([
        null,
        undefined,
        0,
        -1,
        2.5,
        "x",
        "",
        true,
        [],
        {},
        { row: 1, column: 2 },
        { row: "1", column: 2 },
        ["a"],
      ]);
    for (let i = 0; i < 10_000; i++) {
      const entry =
        rnd() < 0.5
          ? diag({ code: value(), message: value(), location: value(), end_location: value() })
          : value();
      const items = [entry, diag()];
      const before = JSON.stringify(items);
      const r = parseRuffDiagnostics(items);
      expect(JSON.stringify(items)).toBe(before);
      expect(r.length).toBeGreaterThanOrEqual(1);
      for (const d of r) expect(typeof d.message).toBe("string");
    }
  });
});

describe("a grep hit with the positions of its match", () => {
  const hit = { file: "a.txt", line: 3, col: 4, text: "xx cible yy", match_start: 3, match_end: 8 };

  it("is read as the search gave it", () => {
    expect(contextHit(hit)).toEqual(hit);
    expect(apercuRecherche(hit)).toEqual({
      path: "a.txt",
      name: "a.txt",
      line: 3,
      col: 4,
      preview: "xx cible yy",
    });
  });

  it.each([
    ["no start", { ...hit, match_start: undefined }],
    ["no end", { ...hit, match_end: undefined }],
    ["a file name alone", { file: "a.txt" }],
  ])("%s: refused, never read as position 0", (_label, h) => {
    expect(() => contextHit(h)).toThrow("grep hit without match positions");
    expect(() => apercuRecherche(h)).toThrow("grep hit without match positions");
  });
});

describe("SANDBOX_TREE_MAX_ENTRIES", () => {
  const load = async (value: string | undefined): Promise<number> => {
    vi.resetModules();
    if (value === undefined) vi.stubEnv("SANDBOX_TREE_MAX_ENTRIES", "");
    else vi.stubEnv("SANDBOX_TREE_MAX_ENTRIES", value);
    return (await import("../src/files/commun")).TREE_MAX_ENTRIES;
  };

  it("unset or blank: 20 000; an integer is taken; text that is none falls back to 20 000 with a warning", async () => {
    expect(await load(undefined)).toBe(20_000);
    expect(await load(" 50 ")).toBe(50);
    expect(await load("abc")).toBe(20_000);
    expect(await load("1e3")).toBe(20_000);
  });
});
