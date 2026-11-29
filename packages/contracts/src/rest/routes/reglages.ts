// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/reglages.ts — REST route contracts of the reglages domain. */
import * as reglages from "../reglages";
import { schemaOk } from "../commun";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("reglages", "GET", "/api/settings", reglages.schemaReglages),
  c("reglages", "PUT", "/api/settings", schemaOk, reglages.schemaCorpsReglages),
  c("reglages", "POST", "/api/settings/avatar", reglages.schemaReponseAvatar),
  c("reglages", "DELETE", "/api/settings/avatar", schemaOk),
  // Écart voulu au Python : refusée (403) pour tous, l'avatar de l'assistant est le logo de l'application.
  c("reglages", "POST", "/api/settings/assistant-avatar", reglages.schemaReponseAvatar),
  c("reglages", "GET", "/api/settings/agent-templates", reglages.schemaReponseModelesAgents),
  c("reglages", "GET", "/api/help/readme", reglages.schemaReponseAide),
];
