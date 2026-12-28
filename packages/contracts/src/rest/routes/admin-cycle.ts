// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-cycle.ts — REST route contracts of the admin-cycle domain. */
import * as adminCycle from "../admin-cycle";
import { contracts } from "../contrat";

export const routes = contracts("admin-cycle", {
  "POST /api/admin/restart": adminCycle.schemaReponseRedemarrage,
  "POST /api/admin/cache/invalidate": adminCycle.schemaReponseInvalidationCaches,
});
