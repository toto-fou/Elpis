// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-cycle.ts — REST route contracts of the admin-cycle domain. */
import * as adminCycle from "../admin-cycle";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("admin-cycle", "POST", "/api/admin/restart", adminCycle.schemaReponseRedemarrage),
  c("admin-cycle", "POST", "/api/admin/cache/invalidate", adminCycle.schemaReponseInvalidationCaches),
];
