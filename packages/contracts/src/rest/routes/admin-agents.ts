// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-agents.ts — REST route contracts of the admin-agents domain. */
import * as adminAgents from "../admin-agents";
import { contracts } from "../contrat";

export const routes = contracts("admin-agents", {
  "GET /api/admin/agents": adminAgents.schemaReponseReglagesAgents,
  "POST /api/admin/agents": [
    adminAgents.schemaReponseReglagesAgentsEcrits,
    adminAgents.schemaCorpsReglagesAgents,
  ],
});
