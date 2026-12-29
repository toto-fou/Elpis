// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/prompts.ts — REST route contracts of the prompts domain. */
import * as prompts from "../prompts";
import { schemaOk } from "../commun";
import { contracts } from "../contrat";

export const routes = contracts("prompts", {
  "GET /api/prompts": prompts.schemaReponsePrompts,
  "POST /api/prompts": [prompts.schemaReponseNouveauPrompt, prompts.schemaCorpsPrompt],
  "DELETE /api/prompts/:prompt_id": schemaOk,
  "GET /api/prompts/shared": prompts.schemaReponsePromptsPartages,
  "POST /api/prompts/share": [prompts.schemaReponsePartagePrompt, prompts.schemaCorpsPartagePrompt],
  "DELETE /api/prompts/shared/all": schemaOk,
  "DELETE /api/prompts/shared/:prompt_id": schemaOk,
  "POST /api/prompts/shared/delete-batch": [
    prompts.schemaReponseSuppressionPrompts,
    prompts.schemaCorpsIdsPrompts,
  ],
  "GET /api/prompt-templates": prompts.schemaReponseModelesPrompt,
  "POST /api/prompt-templates": [prompts.schemaReponseModelePrompt, prompts.schemaCorpsModelePrompt],
  "PUT /api/prompt-templates/:template_id": [
    prompts.schemaReponseModelePrompt,
    prompts.schemaCorpsModelePrompt,
  ],
  "DELETE /api/prompt-templates/:template_id": schemaOk,
});
