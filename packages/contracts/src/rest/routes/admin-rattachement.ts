// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-rattachement.ts — REST route contracts of the admin-rattachement domain. */
import * as adminRattachement from "../admin-rattachement";
import { schemaOk } from "../commun";
import { contracts } from "../contrat";

export const routes = contracts("admin-rattachement", {
  "POST /api/admin/users/:target_id/identity/detach": [schemaOk, adminRattachement.schemaCorpsDetachement],
  "GET /api/admin/auth/providers/:id/prelinks": adminRattachement.schemaReponseRattachementsPrepares,
  "POST /api/admin/auth/providers/:id/prelinks": [
    adminRattachement.schemaRattachementPrepare,
    adminRattachement.schemaCorpsRattachementPrepare,
  ],
  "DELETE /api/admin/auth/providers/:id/prelinks/:prelink_id": schemaOk,
});
