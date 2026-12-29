// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/memoire.ts — REST route contracts of the memoire domain. */
import * as memoire from "../memoire";
import { contracts } from "../contrat";

export const routes = contracts("memoire", {
  "GET /api/memory/state": memoire.schemaReponseEtatMemoire,
  "PUT /api/memory/state/:kind": [memoire.schemaReponseEcritureMemoire, memoire.schemaCorpsEcritureMemoire],
  "GET /api/memory/audit": memoire.schemaReponseAuditMemoire,
  "DELETE /api/memory/state": memoire.schemaReponseEffacementMemoire,
  "GET /api/memory/ops/:op": memoire.schemaVueEcritureMemoire,
  "POST /api/memory/ops/:op/undo": memoire.schemaReponseAnnulationMemoire,
});
