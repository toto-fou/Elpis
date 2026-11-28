// SPDX-License-Identifier: MIT
/** apps/core/src/tools/builtin/question-arguments-schema.ts — what `ask_user` accepts from the model: its questions as a list, a JSON list written as text or one question; each question is read by the tool itself (malformed ones are skipped). */
import { forwarded, list } from "@elpis/mcp-tools";
import { z } from "zod";

export const askUserArgumentsSchema = z.strictObject({
  questions: list(forwarded(), { fromText: true, single: true }),
});
export type AskUserArguments = z.output<typeof askUserArgumentsSchema>;
