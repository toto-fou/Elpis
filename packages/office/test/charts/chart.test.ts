// SPDX-License-Identifier: MIT
/** packages/office/test/charts/chart.test.ts — native charts: what they cannot show is told, and a chart of a file is read point by point. */
import { describe, expect, it } from "vitest";

import { readFigure } from "../../src/charts/chart";
import { chartPart } from "../../src/charts/part";
import { readChart } from "../../src/charts/read";
import { readTheme } from "../../src/design/theme";
import { Notes } from "../../src/input/fields";
import type { Fields } from "../../src/input/fields";
import { parseXml, xmlText } from "../../src/ooxml/xml";

const MONTHS = Array.from({ length: 13 }, (_, i) => `M${i}`);
const option = (kind: string, series: Fields[]): Fields => ({
  title: { text: "Sales" },
  xAxis: { type: "category", data: MONTHS },
  yAxis: { type: "value" },
  series,
  _elpis: { kind },
});
const remarks = (kind: string, series: Fields[]): string[] => {
  const notes = new Notes();
  readFigure(option(kind, series), "en-US", notes);
  return notes.warnings;
};

describe("a native chart", () => {
  it("has a series that waits for its values", () => {
    const series = [
      { type: "line", name: "Plan", data: MONTHS.map((_, i) => i) },
      { type: "line", name: "Actual", data: MONTHS.map(() => "-") },
    ];
    const figure = readFigure(option("line", series), "en-US", new Notes());
    if (figure.form !== "chart") throw new Error("not a chart");
    const look = { theme: readTheme("", new Notes()), language: "en-US", size: 10, width: 400, height: 200 };
    const source = { categories: "A", series: [{ name: "B", values: "B" }] };
    expect(xmlText(chartPart(figure.chart, look, source))).not.toContain('val="-1"');
  });

  it("tells what Office does not draw", () => {
    const data = MONTHS.map((_, i) => i);
    const trend = { type: "line", name: "Trend A", silent: true, data };
    expect(remarks("line", [{ type: "line", name: "A", step: "middle", data }])).toEqual([
      "chart 'Sales': its steps are drawn as plain lines",
    ]);
    expect(
      remarks("area", [{ type: "line", name: "A", stack: "total", areaStyle: {}, data }, trend]),
    ).toEqual(["chart 'Sales': it has no trend line: Office draws none on stacked series"]);
    const cloud = { type: "scatter", data: [[1, 2, 3]], markLine: { data: [{ yAxis: 2, name: "Goal" }] } };
    expect(remarks("bubble", [cloud])[0]).toMatch(/is drawn as shapes/u);
  });
});

describe("a chart of a file", () => {
  it("keeps each value under its point, and no title but its own", () => {
    const points = (list: readonly (readonly [number, string])[]): string =>
      list.map(([at, value]) => `<c:pt idx="${at}"><c:v>${value}</c:v></c:pt>`).join("");
    const root =
      parseXml(`<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:chart><c:plotArea>
<c:lineChart><c:ser><c:tx><c:v>Actual</c:v></c:tx><c:cat>${points([
        [0, "Jan"],
        [1, "Feb"],
        [2, "Mar"],
      ])}</c:cat><c:val>${points([
        [0, "10"],
        [2, "30"],
      ])}</c:val></c:ser></c:lineChart>
<c:valAx><c:title><a:t>Amount</a:t></c:title></c:valAx></c:plotArea></c:chart></c:chartSpace>`);
    expect(readChart(root)).toEqual({
      type: "line",
      title: "",
      categories: ["Jan", "Feb", "Mar"],
      series: [{ name: "Actual", values: [10, null, 30] }],
    });
  });
});
