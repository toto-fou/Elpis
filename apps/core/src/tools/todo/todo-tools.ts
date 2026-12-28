// SPDX-License-Identifier: MIT
/** apps/core/src/tools/todo/todo-tools.ts — what the `todo` tools publish to the model: text, hints and result; their arguments are described where they are read. */
import { boolean, integer, list, map, outcome, publishedSchema, publishedTool, text } from "@elpis/mcp-tools";
import type { ToolFamily } from "@elpis/mcp-tools";
import { z } from "zod";

import { todowriteArgumentsSchema } from "./todo-arguments-schema";

const TODO: ToolFamily = {
  famille: "todo",
  category: { name: "task", label: "Tasks", icon: "ph-list-checks", color: "emerald", hidden: true },
};

export const todowriteTool = publishedTool({
  ...TODO,
  name: "todowrite",
  arguments: todowriteArgumentsSchema,
  description: `Create and maintain the task list for the current session. Replaces the WHOLE list on every call: send every item, each with its \`content\` AND its \`status\`.

When to use — proactively when:
- the task needs 3+ distinct steps, or the user gives multiple tasks;
- new instructions arrive mid-task (capture them as todos);
- you start a step → mark it \`in_progress\` (exactly ONE at a time);
- you finish a step → mark it \`completed\` IMMEDIATELY (never batch
  completions), and add any follow-up discovered along the way.

When NOT to use: single straightforward task, purely informational
request, <3 trivial steps. When in doubt, use it.

Rules:
- status: pending | in_progress | completed | cancelled — required on
  EVERY item, including the ones that did not change.
- \`completed\` only when the work is actually done and verified — never
  on intent. If blocked, keep it \`in_progress\` and add a todo
  describing the blocker.
- Items are short (a few words), specific and actionable. Copy
  unchanged items verbatim from the latest \`checklist\` (or the
  <todo_status> block); keep user-provided commands verbatim.
- Do not resend an unchanged list.`,
  hints: [],
  policy: { deny_for: ["subagent"], serial: true, replay_safe: true },
  result: publishedSchema(
    z.object({
      ok: outcome(true),
      done: integer().describe("Completed todos"),
      total: integer().describe("Total number of todos"),
      remaining: integer().describe("Todos still pending or in progress"),
      in_progress: text().default("").describe("The task in progress, if any"),
      completed_now: list(text()).optional().describe("Tasks completed by THIS call"),
      checklist: text().describe("The list as stored — copy items verbatim next time"),
      notes: list(text()).optional().describe("Warnings and hints"),
      persisted: boolean().describe("True if saved to the chat (survives reload)"),
      todos: list(map(text())).optional(),
    }),
  ),
});
