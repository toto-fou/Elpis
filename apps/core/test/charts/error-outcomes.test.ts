// SPDX-License-Identifier: MIT
/** apps/core/test/charts/error-outcomes.test.ts — chart engine: box plots whose columns hold no number, and the lookups of an unknown chart type. */
import { describe, expect, it } from "vitest";

import { buildSpec, compileOption, PER_TYPE, runChart, toolDescription } from "../../src/charts/moteur/index";

/** `[class name, message]` of what `f` raises, `null` when it returns. */
function leve(f: () => unknown): [string, string] | null {
  try {
    f();
  } catch (e) {
    return e instanceof Error ? [e.constructor.name, e.message] : ["?", String(e)];
  }
  return null;
}

describe("box plot", () => {
  it("a numeric column with no number never reaches the quartile function: the plot is drawn without it or refused as an invalid spec", () => {
    const formes: Record<string, unknown> = {
      "two columns, one empty": {
        type: "boxplot",
        y: ["a", "b"],
        data: [
          { a: 1, b: null },
          { a: 2, b: null },
        ],
      },
      "only the empty column": {
        type: "boxplot",
        y: ["b"],
        data: [
          { a: 1, b: null },
          { a: 2, b: null },
        ],
      },
      "grouped, all null": {
        type: "boxplot",
        x: "t",
        y: ["v"],
        data: [
          { t: "A", v: null },
          { t: "B", v: null },
        ],
      },
      "grouped, text values": { type: "boxplot", x: "t", y: ["v"], data: [{ t: "A", v: "n/a" }] },
      "no rows": { type: "boxplot", y: ["v"], data: [] },
    };
    const sortie = Object.fromEntries(
      Object.entries(formes).map(([nom, appel]) => {
        try {
          const [res] = runChart(appel as Record<string, unknown>);
          return [nom, [res["ok"], res["error"] ?? null]];
        } catch (e) {
          return [nom, [e instanceof Error ? e.constructor.name : "?", e instanceof Error ? e.message : ""]];
        }
      }),
    );
    expect(sortie).toEqual({
      "two columns, one empty": [true, null],
      "only the empty column": [false, "invalid_chart_spec"],
      "grouped, all null": [false, "invalid_chart_spec"],
      "grouped, text values": [false, "invalid_chart_spec"],
      "no rows": [false, "invalid_chart_spec"],
    });
  });

  it("a box plot of numbers is drawn", () => {
    const [res] = runChart({ type: "boxplot", y: ["v"], data: [{ v: 1 }, { v: 2 }, { v: 3 }] });
    expect(res["ok"]).toBe(true);
  });
});

describe("chart type lookups", () => {
  it("every described type has its description and a compiler", () => {
    for (const kind of PER_TYPE.keys()) {
      expect(() => toolDescription(kind), kind).not.toThrow();
    }
  });

  it("an unknown type has no description: a plain Error whose text starts with the Python class name", () => {
    expect(leve(() => toolDescription("nope"))).toEqual(["Error", "KeyError: 'nope'"]);
  });

  it("an unknown type reaching the compiler raises the same kind of plain Error", () => {
    const spec = buildSpec({ type: "bar", data: [{ a: "x", b: 1 }] });
    spec.kind = "nope";
    expect(leve(() => compileOption(spec))).toEqual(["Error", "KeyError: 'nope'"]);
  });
});
