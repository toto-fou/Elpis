// SPDX-License-Identifier: MIT
/** apps/core/test/charts/moteur-primitives.test.ts — tolerant reading, specification and arithmetic of the chart engine, replayed from the recording. */
import { describe, expect, it } from "vitest";

import { toNumber, toRecords, Notes } from "../../src/charts/moteur/normalise";
import { expectRecorded, recording, replaySection, tablesNow } from "./replay";

const V = recording();

describe("engine tables", () => {
  it("types, option aliases, roles and arguments are the recorded ones", () => {
    const now = tablesNow();
    for (const key of [
      "KINDS",
      "ALIAS_OPTIONS",
      "AMBIGUOUS",
      "ARG_ALIASES",
      "ROLE_NAMES",
      "MAX_ROWS",
      "MAX_SERIES",
    ])
      expectRecorded(key, now[key], V.tables[key]);
  });

  it("parameters announced to the 30 tools are the recorded ones", () => {
    const now = tablesNow();
    for (const key of ["PER_TYPE", "PARAM_SCHEMAS", "PARAM_DEFAULTS", "ROW_SCHEMA", "descriptions"])
      expectRecorded(key, now[key], V.tables[key]);
    expect(Object.keys(now["PER_TYPE"] as object)).toHaveLength(30);
  });
});

describe("folding, numbers, dates and types", () => {
  it.each([
    ["plis", "fold"],
    ["nombres", "toNumber"],
    ["dates", "toDate and monthKey"],
    ["types", "resolveKind"],
    ["proches", "getCloseMatches (autojunk included)"],
  ])("%s: %s", (section) => {
    expect(replaySection(section)).toBeGreaterThan(0);
  });
});

describe("regular expressions stay linear", () => {
  it("a number followed by tens of thousands of blanks does not block the event loop", () => {
    const t = performance.now();
    expect(toNumber("1" + " ".repeat(64_000) + "!").value).toBeNull();
    expect(toNumber("2" + " ".repeat(64_000) + "k").value).toBe(2000);
    expect(toRecords("| a |\n|" + " ".repeat(64_000) + "x|\n| 1 |", new Notes())).toHaveLength(2);
    expect(performance.now() - t).toBeLessThan(1000);
  });
});

describe("number text past the doubles", () => {
  it("is a coerced cell without a value", () => {
    const n = toNumber("9".repeat(400));
    expect([n.value, n.unit, n.coerced]).toEqual([null, null, true]);
    expect(toNumber("x".repeat(3)).coerced).toBe(false);
  });
});

describe("reading rows", () => {
  it("toRecords: every form of data", () => {
    expect(replaySection("enregistrements")).toBeGreaterThan(0);
  });
});

describe("canonical specification", () => {
  it("buildSpec: columns, roles, options and notes", () => {
    expect(replaySection("specs")).toBeGreaterThan(0);
  });
});

describe("arithmetic as Python does it", () => {
  it.each([
    ["somme", "sum() compensated as Python 3.13 does (integers, then floats)"],
    ["fsomme", "math.fsum"],
    ["statistiques", "statistics: quartiles, median, mean"],
    ["puissances", "cube root and log2 (without the inputs where pow differs with FMA)"],
    ["plancher_log10", "floor of log10 and the power of ten above it"],
    ["p10_negatives", "negative powers of ten"],
    ["divisions", "a // b on floats"],
    ["durees", "timedelta(days=...)"],
    ["produits", "timedelta * 0.02"],
  ])("%s: %s", (section) => {
    expect(replaySection(`maths.${section}`)).toBeGreaterThan(0);
  });
});
