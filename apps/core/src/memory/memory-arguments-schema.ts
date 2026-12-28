// SPDX-License-Identifier: MIT
/** apps/core/src/memory/memory-arguments-schema.ts — what the model may give to the `memory` and `session_search` tools; the published schemas refuse unknown arguments. */
import { choice, integer, maybe, text } from "@elpis/mcp-tools";
import { z } from "zod";

export const memoryArgumentsSchema = z.strictObject({
  action: choice("read", "add", "replace", "remove", "rewrite").describe(
    "read | add | replace | remove | rewrite.",
  ),
  store: choice("memory", "user").describe(
    "'memory' = project/environment notes (MEMORY.md); 'user' = the user's durable profile (USER.md).",
  ),
  content: maybe(
    text(),
    "Entry text (add/replace). For rewrite: the ENTIRE new store content, entries separated by a --- line.",
  ),
  target: maybe(
    text(),
    "Target for replace/remove: the id shown in brackets (e.g. [a1f4]) — the safe form — or an exact excerpt of ONE entry. For read: ids, a folder, or words.",
  ),
  old_text: maybe(text(), "Deprecated alias of target."),
  title: maybe(
    text(),
    // eslint-disable-next-line elpis/english-server-message -- the example is in the user's language
    'The fact itself, IN THE USER\'S LANGUAGE, 12 words at most, shown to the user after "Remembered" (e.g. « Export : virgules dans les montants »). Never "I", "noted" or "I will remember". Purely visual: does not affect what is memorized.',
  ),
});

export const sessionSearchArgumentsSchema = z.strictObject({
  query: text().default("").describe("Keywords to search for in past sessions."),
  limit: integer().default(5).describe("Max number of results (1-20)."),
  ref: maybe(
    integer(),
    "Read ONE passage in full: the `ref` of a previous result (then `query` is ignored).",
  ),
});
