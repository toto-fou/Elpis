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
  // Deliberate deviation: refused (403) for all, the assistant avatar is the application logo.
  c("reglages", "POST", "/api/settings/assistant-avatar", reglages.schemaReponseAvatar),
  c("reglages", "GET", "/api/settings/agent-templates", reglages.schemaReponseModelesAgents),
  c("reglages", "GET", "/api/help/readme", reglages.schemaReponseAide),
];
