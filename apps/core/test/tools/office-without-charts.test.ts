// SPDX-License-Identifier: MIT
/** apps/core/test/tools/office-without-charts.test.ts — the published Office definitions in a turn without a chart tool: no reference left, the charts given by their values still there. */
import { readFileSync } from "node:fs";

import type { Dict } from "@elpis/common";
import { describe, expect, it } from "vitest";

import { withoutUnavailableCharts } from "../../src/tools/office-without-charts";

const GOLDEN = new URL("../../../toolhost/src/mcp/office/office.golden.json", import.meta.url);
/** The definitions as the core offers them: name, description, parameters. */
const OFFICE = (JSON.parse(readFileSync(GOLDEN, "utf8")) as { outils: Dict[] }).outils.map(
  ({ name, description, inputSchema: parameters }): Dict => ({
    type: "function",
    function: { name, description, parameters },
  }),
);
const CHART: Dict = {
  type: "function",
  function: { name: "chart_bar", description: "Bar chart", parameters: {} },
};
interface Offered {
  name: string;
  description: string;
}
const offered = (definitions: Dict[]): Offered[] => definitions.map((d) => d["function"] as Offered);

describe("the Office tools without a chart tool", () => {
  const without = offered(withoutUnavailableCharts(OFFICE));

  it("name no chart tool nor reference, and still say how to give the values of a chart", () => {
    const placing = without.filter(({ name }) => /^(?:docx|pptx)_(?:create|edit)$/u.test(name));
    expect(placing).toHaveLength(4);
    for (const tool of placing) {
      expect(JSON.stringify(tool), tool.name).not.toMatch(/chart_|!a1b2c3d4e5f6/u);
      expect(tool.description, tool.name).toMatch(/chart/u);
    }
  });

  it("keep every other line, and the charts a workbook draws itself", () => {
    for (const [i, before] of offered(OFFICE).entries()) {
      const lines = before.description.split("\n");
      const kept = lines.filter((line) => !line.includes("made first with a chart_* tool"));
      expect(without[i]?.description, before.name).toBe(kept.join("\n"));
      expect(lines.length - kept.length, before.name).toBeLessThanOrEqual(1);
    }
    expect(without.find(({ name }) => name === "xlsx_edit")?.description).toContain("op:'add_chart'");
  });

  it("are left as they are when a chart tool is offered", () => {
    const all = [...OFFICE, CHART];
    expect(withoutUnavailableCharts(all)).toBe(all);
  });
});
