// SPDX-License-Identifier: MIT
/** apps/core/test/charts/frozen-office-options.test.ts — the ECharts options frozen in tests/office/chart_options.json (read by the Office worker tests) still match what the TS chart engine produces. */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { stringifyExactInts } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { describe, expect, it } from "vitest";

import { runChart } from "../../src/charts/moteur/index";

const FROZEN = JSON.parse(
  readFileSync(join(import.meta.dirname, "../../../../tests/office/chart_options.json"), "utf8"),
) as Record<string, unknown>;

interface Table {
  columns: string[];
  rows: unknown[][];
  [k: string]: unknown;
}

/** Option as plain JSON; table column order is irrelevant, so each row becomes a column-keyed record. */
function normalise(option: unknown): unknown {
  const plain = JSON.parse(stringifyExactInts(option)) as { _elpis?: { table?: Table } };
  const table = plain._elpis?.table;
  if (table) {
    const rows = table.rows.map((row) => Object.fromEntries(table.columns.map((c, i) => [c, row[i]])));
    plain._elpis = {
      ...plain._elpis,
      table: { ...table, columns: [...table.columns].sort(), rows } as never,
    };
  }
  return plain;
}

describe("options frozen for the Office worker tests", () => {
  it("covers a meaningful set of calls", () => {
    expect(Object.keys(FROZEN).length).toBeGreaterThanOrEqual(20);
  });

  it.each(Object.keys(FROZEN))("%s", (key) => {
    const [, option] = runChart(JSON.parse(key) as Dict);
    expect(normalise(option)).toEqual(normalise(FROZEN[key]));
  });
});
