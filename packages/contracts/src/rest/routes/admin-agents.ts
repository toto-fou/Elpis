// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-agents.ts — REST route contracts of the admin-agents domain. */
import * as adminAgents from "../admin-agents";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("admin-agents", "GET", "/api/admin/agents", adminAgents.schemaReponseReglagesAgents),
  c(
    "admin-agents",
    "POST",
    "/api/admin/agents",
    adminAgents.schemaReponseReglagesAgentsEcrits,
    adminAgents.schemaCorpsReglagesAgents,
  ),
];
