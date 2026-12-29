// SPDX-License-Identifier: MIT
/** apps/core/src/tools/todo/todo-arguments-schema.ts — what the model may give to `todowrite`: an item may be plain text (its content), and its status is any text or `null` (the todo list reads the synonyms); other keys of an item are ignored. */
import { choice, list, published, publishedSchema, text } from "@elpis/mcp-tools";
import { z } from "zod";

const todoItem = z.preprocess(
  (v) => (typeof v === "string" ? { content: v } : v),
  z.object({ content: text(), status: text().nullable().default("") }),
);

/** The item the model is told to send; `todoItem` reads more. */
const publishedItem = z.strictObject({
  content: text().describe(
    "The task, short and actionable (a few words). Copy it verbatim from the previous list when it has not changed.",
  ),
  status: choice("pending", "in_progress", "completed", "cancelled").describe(
    "pending | in_progress | completed | cancelled",
  ),
});

export const todowriteArgumentsSchema = z.strictObject({
  todos: published(
    { ...publishedSchema(list(publishedItem)), description: "the COMPLETE updated list (max 50 items)." },
    list(todoItem),
  ),
});
