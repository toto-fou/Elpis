// SPDX-License-Identifier: MIT
/** apps/core/src/tools/mcp/chart-tools.ts — what a `chart_<type>` tool publishes to the model, from the table of chart types. */
import { list, maybe, publishedTool, results, success, text } from "@elpis/mcp-tools";
import type { ToolFamily } from "@elpis/mcp-tools";

import { chartArgumentsSchema } from "./chart-arguments-schema";

const CHART: ToolFamily = {
  famille: "chart",
  category: { name: "chart", label: "Charts", icon: "ph-chart-bar", color: "emerald" },
};

const RESULT = results(
  success(
    `Result of every \`\`chart_<type>\`\` tool — a \`\`!<id>\`\` reference the UI
expands into an ECharts figure (or a sortable table / KPI tiles).`,
    {
      ref: text().describe("The ``!<id>`` token to write alone on its own line."),
      chart_id: text().describe("Internal chart identifier."),
      chart_type: text().describe("What was drawn (bar, heatmap, table…)."),
      summary: maybe(text(), "One line: what was drawn, from which columns."),
      fixes: maybe(list(text()), "What was understood for you (no need to redo the call)."),
      warnings: maybe(list(text()), "What had to be ignored or chosen."),
    },
  ),
);

/** The tool of the chart type `kind`, whose own options are `options`. */
export const chartTool = (kind: string, description: string, options: readonly string[]) =>
  publishedTool({
    ...CHART,
    name: `chart_${kind}`,
    arguments: chartArgumentsSchema(options),
    description,
    hints: ["idempotent"],
    result: RESULT,
  });
