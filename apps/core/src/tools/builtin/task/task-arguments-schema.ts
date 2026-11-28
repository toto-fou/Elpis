// SPDX-License-Identifier: MIT
/** apps/core/src/tools/builtin/task/task-arguments-schema.ts — what `task` and its channel tools (`task_status`, `task_wait`, `task_send`) accept from the model, as their definitions publish it; the roster, the caps and the clamps stay in the handlers. */
import { boolean, integer, text } from "@elpis/mcp-tools";
import { z } from "zod";

const flag = () =>
  boolean()
    .nullish()
    .transform((v) => v ?? false);

/** Published as required, read as empty when absent or null: a resume takes its agent type from its stored run, the label falls back to the agent type. */
const optionalText = () =>
  text()
    .nullish()
    .transform((v) => v ?? "");

export const taskArgumentsSchema = z.object({
  description: optionalText(),
  prompt: text(),
  subagent_type: optionalText().transform((v) => v.trim()),
  task_id: text().nullish(),
  read_only: flag(),
  background: flag(),
  max_seconds: z.preprocess((v) => (v === "" ? null : v), integer({ min: 30 }).nullish()),
  inherit: flag(),
});
export type TaskArguments = z.output<typeof taskArgumentsSchema>;

/** The text fields of a `task` call, each read alone (empty when it does not read): what the failed run of a call refused for its arguments records. */
export const taskIdentitySchema = z
  .object({
    description: taskArgumentsSchema.shape.description.catch(""),
    prompt: taskArgumentsSchema.shape.prompt.catch(""),
    subagent_type: taskArgumentsSchema.shape.subagent_type.catch(""),
    task_id: taskArgumentsSchema.shape.task_id.catch(null),
  })
  .catch({ description: "", prompt: "", subagent_type: "", task_id: null });

export const taskStatusArgumentsSchema = z.object({ task_id: text() });

export const taskWaitArgumentsSchema = z.object({ task_id: text(), timeout_s: integer().nullish() });

export const taskSendArgumentsSchema = z.object({ task_id: text(), message: text(), wrap_up: flag() });
