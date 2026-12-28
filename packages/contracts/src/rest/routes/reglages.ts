// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/reglages.ts — REST route contracts of the reglages domain. */
import * as reglages from "../reglages";
import { schemaOk } from "../commun";
import { contracts } from "../contrat";

export const routes = contracts("reglages", {
  "GET /api/settings": reglages.schemaReglages,
  "PUT /api/settings": [schemaOk, reglages.schemaCorpsReglages],
  "POST /api/settings/avatar": reglages.schemaReponseAvatar,
  "DELETE /api/settings/avatar": schemaOk,
  // Deliberate deviation: refused (403) for all, the assistant avatar is the application logo.
  "POST /api/settings/assistant-avatar": reglages.schemaReponseAvatar,
  "GET /api/settings/agent-templates": reglages.schemaReponseModelesAgents,
  "GET /api/help/readme": reglages.schemaReponseAide,
});
