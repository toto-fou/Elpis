// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/prompts.ts — REST route contracts of the prompts domain. */
import * as prompts from "../prompts";
import { schemaOk } from "../commun";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("prompts", "GET", "/api/prompts", prompts.schemaReponsePrompts),
  c("prompts", "POST", "/api/prompts", prompts.schemaReponseNouveauPrompt, prompts.schemaCorpsPrompt),
  c("prompts", "DELETE", "/api/prompts/:prompt_id", schemaOk),
  c("prompts", "GET", "/api/prompts/shared", prompts.schemaReponsePromptsPartages),
  c(
    "prompts",
    "POST",
    "/api/prompts/share",
    prompts.schemaReponsePartagePrompt,
    prompts.schemaCorpsPartagePrompt,
  ),
  c("prompts", "DELETE", "/api/prompts/shared/all", schemaOk),
  c("prompts", "DELETE", "/api/prompts/shared/:prompt_id", schemaOk),
  c(
    "prompts",
    "POST",
    "/api/prompts/shared/delete-batch",
    prompts.schemaReponseSuppressionPrompts,
    prompts.schemaCorpsIdsPrompts,
  ),
  c("prompts", "GET", "/api/prompt-templates", prompts.schemaReponseModelesPrompt),
  c(
    "prompts",
    "POST",
    "/api/prompt-templates",
    prompts.schemaReponseModelePrompt,
    prompts.schemaCorpsModelePrompt,
  ),
  c(
    "prompts",
    "PUT",
    "/api/prompt-templates/:template_id",
    prompts.schemaReponseModelePrompt,
    prompts.schemaCorpsModelePrompt,
  ),
  c("prompts", "DELETE", "/api/prompt-templates/:template_id", schemaOk),
];
