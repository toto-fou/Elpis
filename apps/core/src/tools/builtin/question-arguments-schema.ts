// SPDX-License-Identifier: MIT
/** apps/core/src/tools/builtin/question-arguments-schema.ts — what `ask_user` accepts from the model: its questions as a list, a JSON list written as text or one question; each question is read by the tool itself (malformed ones are skipped). Unknown arguments are ignored: the interface shows the questionnaire from the call's arguments whatever the result. */
import { forwarded, list } from "@elpis/mcp-tools";
import { z } from "zod";

export const askUserArgumentsSchema = z.object({
  questions: list(forwarded(), { fromText: true, single: true }),
});
