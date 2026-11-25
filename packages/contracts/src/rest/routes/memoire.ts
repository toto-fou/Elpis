// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/memoire.ts — REST route contracts of the memoire domain. */
import * as memoire from "../memoire";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("memoire", "GET", "/api/memory/state", memoire.schemaReponseEtatMemoire),
  c(
    "memoire",
    "PUT",
    "/api/memory/state/:kind",
    memoire.schemaReponseEcritureMemoire,
    memoire.schemaCorpsEcritureMemoire,
  ),
  c("memoire", "GET", "/api/memory/audit", memoire.schemaReponseAuditMemoire),
  c("memoire", "DELETE", "/api/memory/state", memoire.schemaReponseEffacementMemoire),
  c("memoire", "GET", "/api/memory/ops/:op", memoire.schemaVueEcritureMemoire),
  c("memoire", "POST", "/api/memory/ops/:op/undo", memoire.schemaReponseAnnulationMemoire),
];
