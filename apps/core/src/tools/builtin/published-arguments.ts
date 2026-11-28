// SPDX-License-Identifier: MIT
/** apps/core/src/tools/builtin/published-arguments.ts — a built-in tool's argument schema checked against its published OpenAI definition when its module loads: the same argument names and required ones, or the core does not start. */
import { estDict } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { checkArgumentNames } from "@elpis/mcp-tools";
import type { ToolArgumentsSchema } from "@elpis/mcp-tools";

/** Throws when `schema` and the parameters of `definition` differ (names, required ones); `optionalAnyway`: published as required, read when absent by design. */
export function checkBuiltinArguments(
  definition: Readonly<Dict>,
  schema: ToolArgumentsSchema,
  optionalAnyway: readonly string[] = [],
): void {
  const fn = definition["function"];
  const name = estDict(fn) && typeof fn["name"] === "string" ? fn["name"] : "?";
  checkArgumentNames(name, estDict(fn) ? fn["parameters"] : undefined, schema, optionalAnyway);
}
