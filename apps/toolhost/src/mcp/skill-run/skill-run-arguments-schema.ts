// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/skill-run/skill-run-arguments-schema.ts — what the model may give to `skill_run_script`; the published schema refuses unknown arguments. */
import { integer, list, map, text } from "@elpis/mcp-tools";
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
  name: text(),
  script: text(),
  args: list(textOrNumber).nullable().default(null),
  env: map(textOrNumber).nullable().default(null),
  timeout_sec: integer().nullable().default(null),
});
