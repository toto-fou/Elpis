// SPDX-License-Identifier: MIT
/** apps/core/src/tools/builtin/agent-save-arguments-schema.ts — what `agent_save` accepts from the model, as its definition publishes it; names, lengths, categories and servers are checked after, by the tool and the shared settings validation. */
import { boolean, choice, integer, list, text } from "@elpis/mcp-tools";
import { z } from "zod";

import { CUSTOM_ITERS_MAX } from "./task/fiche-agent";
import { MODES_REFLEXION } from "./task/reglages";

const texts = () =>
  list(text())
    .nullish()
    .transform((v) => v ?? []);

export const agentSaveArgumentsSchema = z.strictObject({
  name: text(),
  description: text(),
  prompt: text(),
  tool_categories: texts(),
  mcp_server_ids: texts(),
  read_only: boolean().nullish(),
  max_iters: integer({ min: 1, max: CUSTOM_ITERS_MAX }).nullish(),
  thinking: choice(...MODES_REFLEXION).nullish(),
  replace: boolean()
    .nullish()
    .transform((v) => v ?? false),
});
export type AgentSaveArguments = z.output<typeof agentSaveArgumentsSchema>;
