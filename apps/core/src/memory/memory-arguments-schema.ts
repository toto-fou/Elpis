// SPDX-License-Identifier: MIT
/** apps/core/src/memory/memory-arguments-schema.ts — what the model may give to the `memory` and `session_search` tools; the published schemas refuse unknown arguments. */
import { choice, integer, text } from "@elpis/mcp-tools";
import { z } from "zod";

export const memoryArgumentsSchema = z.strictObject({
  action: choice("read", "add", "replace", "remove", "rewrite"),
  store: choice("memory", "user"),
  content: text().nullable().default(null),
  target: text().nullable().default(null),
  old_text: text().nullable().default(null),
  title: text().nullable().default(null),
});

export const sessionSearchArgumentsSchema = z.strictObject({
  query: text().default(""),
  limit: integer().default(5),
  ref: integer().nullable().default(null),
});
