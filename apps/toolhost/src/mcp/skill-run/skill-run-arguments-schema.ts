// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/skill-run/skill-run-arguments-schema.ts — what the model may give to `skill_run_script`; the published schema refuses unknown arguments. */
import { forwarded, integer, list, map, text } from "@elpis/mcp-tools";
import { z } from "zod";

export const skillRunScriptArgumentsSchema = z.strictObject({
  name: text(),
  script: text(),
  args: list(forwarded()).nullable().default(null),
  env: map(text()).nullable().default(null),
  timeout_sec: integer().nullable().default(null),
});
