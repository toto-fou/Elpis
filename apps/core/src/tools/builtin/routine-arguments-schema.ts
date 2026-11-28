// SPDX-License-Identifier: MIT
/** apps/core/src/tools/builtin/routine-arguments-schema.ts — what `routine_save` accepts from the model, as its definition publishes it; what the values mean (cron, lengths, skills, categories) is checked after, by the routine validation shared with the routes. */
import { boolean, choice, list, text } from "@elpis/mcp-tools";
import { z } from "zod";

export const routineSaveArgumentsSchema = z.strictObject({
  name: text(),
  task_prompt: text(),
  cron_expr: text(),
  system_prompt: text().nullish(),
  skills: list(text()).nullish(),
  tool_categories: list(text())
    .nullish()
    .transform((v) => v ?? []),
  thinking_mode: boolean().nullish(),
  notify_on: choice("all", "error", "none").nullish(),
});
export type RoutineSaveArguments = z.output<typeof routineSaveArgumentsSchema>;
