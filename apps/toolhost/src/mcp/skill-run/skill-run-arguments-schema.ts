// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/skill-run/skill-run-arguments-schema.ts — what the model may give to `skill_run_script`; the published schema refuses unknown arguments. */
import { integer, list, map, text } from "@elpis/mcp-tools";
import { z } from "zod";

/** A script argument or an environment value: text as written, or a finite number (its text is taken from the raw form by the handler). */
const textOrNumber = z
  .custom<unknown>((v) => v !== undefined, { message: "required" })
  .transform((v, ctx) => {
    if (typeof v === "string" || (typeof v === "number" && Number.isFinite(v))) return v;
    ctx.addIssue({ code: "custom", message: "text or a number" });
    return z.NEVER;
  });

export const skillRunScriptArgumentsSchema = z.strictObject({
  name: text(),
  script: text(),
  args: list(textOrNumber).nullable().default(null),
  env: map(textOrNumber).nullable().default(null),
  timeout_sec: integer().nullable().default(null),
});
