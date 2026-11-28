// SPDX-License-Identifier: MIT
/** apps/core/src/tools/todo/todo-arguments-schema.ts — what the model may give to `todowrite`: an item may be plain text (its content), and its status is any text or `null` (the todo list reads the synonyms); other keys of an item are ignored. */
import { list, text } from "@elpis/mcp-tools";
import { z } from "zod";

const todoItem = z.preprocess(
  (v) => (typeof v === "string" ? { content: v } : v),
  z.object({ content: text(), status: text().nullable().default("") }, "a task"),
);

export const todowriteArgumentsSchema = z.strictObject({ todos: list(todoItem) });
