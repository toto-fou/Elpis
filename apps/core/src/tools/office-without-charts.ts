// SPDX-License-Identifier: MIT
/** apps/core/src/tools/office-without-charts.ts — the Office tools of a turn without any `chart_*` tool: their definitions only name the charts given by their values. */
import type { Dict } from "@elpis/common";

/** The tools that can place a chart by its reference. */
const PLACES_CHARTS = /^(?:docx|pptx)_(?:create|edit)$/u;
/** Marks the lines of a description that are about such a chart. */
const REFERENCE = "!a1b2c3d4e5f6";

const nameOf = (definition: Dict): string =>
  String((definition["function"] as Dict | undefined)?.["name"] ?? "");

const withoutReference = (key: string, value: unknown): unknown =>
  key === "description" && typeof value === "string"
    ? value
        .split("\n")
        .filter((line) => !line.includes(REFERENCE))
        .join("\n")
    : value;

/** The definitions offered to the model; those of Office only name charts it can make. */
export function withoutUnavailableCharts(definitions: Dict[]): Dict[] {
  if (definitions.some((d) => nameOf(d).startsWith("chart_"))) return definitions;
  return definitions.map((d) =>
    PLACES_CHARTS.test(nameOf(d)) ? (JSON.parse(JSON.stringify(d), withoutReference) as Dict) : d,
  );
}
