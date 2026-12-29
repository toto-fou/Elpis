// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/skill-run/skill-run-arguments-schema.ts — what the model may give to `skill_run_script`; the published schema refuses unknown arguments. */
import { integer, list, map, maybe, text } from "@elpis/mcp-tools";
import { z } from "zod";

/** A script argument or an environment value: text as written, a finite number, or an integer beyond 2^53 (its digits); the handler takes its text from the raw form. */
const textOrNumber = z
  .custom<unknown>((v) => v !== undefined, { message: "required" })
  .transform((v, ctx) => {
    if (typeof v === "string" || typeof v === "bigint" || (typeof v === "number" && Number.isFinite(v)))
      return v;
    ctx.addIssue({ code: "custom", message: "text or a number" });
    return z.NEVER;
  });

export const skillRunScriptArgumentsSchema = z.strictObject({
  name: text().describe("Skill name exactly as in the skills index; qualified id 'pkg/child' accepted."),
  script: text().describe(
    "Bundled SCRIPT path RELATIVE to the skill folder, e.g. 'scripts/run.py'. Must end in a supported extension: .py .sh .bash .js .pl.",
  ),
  args: maybe(
    list(textOrNumber),
    "Optional list of string arguments passed to the script. Relative paths resolve against /work (your sandbox working dir), so pass sandbox files as you see them: 'src/main.py', 'tests/', '/work/data.csv'.",
  ),
  env: maybe(
    map(textOrNumber),
    "Optional environment variables for the script (the skill's documented knobs, e.g. {'APPLY': '1'}). Keys must be UPPER_SNAKE_CASE; PATH/HOME/LD_* are rejected.",
  ),
  timeout_sec: maybe(integer(), "Optional wall-clock timeout (default 60s, max 300s)."),
});
