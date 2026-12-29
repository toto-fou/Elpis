// SPDX-License-Identifier: MIT
/** apps/core/src/tools/mcp/chart-arguments-schema.ts — what the model may give to a `chart_<type>` tool: `title` and the three flags are read here, `data` and every other option go as received to the chart engine, which reads them itself; the published schemas refuse unknown arguments. */
import { boolean, forwarded, text } from "@elpis/mcp-tools";
import type { ToolArgumentsSchema } from "@elpis/mcp-tools";
import { z } from "zod";

import { PARAM_DEFAULTS, PARAM_SCHEMAS } from "../../charts/moteur/index";

/** Options the family reads as flags. */
export const CHART_FLAGS: ReadonlySet<string> = new Set(["horizontal", "show_values", "trend"]);

/** Argument schema of the chart type whose own options are `options`. */
export function chartArgumentsSchema(options: readonly string[]): ToolArgumentsSchema {
  const shape: Record<string, z.ZodType<unknown, unknown>> = {
    data: forwarded(PARAM_SCHEMAS["data"]),
    title: text().default(""),
  };
  for (const name of options)
    shape[name] = CHART_FLAGS.has(name)
      ? boolean().default(PARAM_DEFAULTS[name] === true)
      : forwarded(PARAM_SCHEMAS[name]).default(PARAM_DEFAULTS[name]);
  return z.strictObject(shape);
}
