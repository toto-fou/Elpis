// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-rattachement.ts — REST route contracts of the admin-rattachement domain. */
import * as adminRattachement from "../admin-rattachement";
import { schemaOk } from "../commun";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c(
    "admin-rattachement",
    "POST",
    "/api/admin/users/:target_id/identity/detach",
    schemaOk,
    adminRattachement.schemaCorpsDetachement,
  ),
  c(
    "admin-rattachement",
    "GET",
    "/api/admin/auth/providers/:id/prelinks",
    adminRattachement.schemaReponseRattachementsPrepares,
  ),
  c(
    "admin-rattachement",
    "POST",
    "/api/admin/auth/providers/:id/prelinks",
    adminRattachement.schemaRattachementPrepare,
    adminRattachement.schemaCorpsRattachementPrepare,
  ),
  c("admin-rattachement", "DELETE", "/api/admin/auth/providers/:id/prelinks/:prelink_id", schemaOk),
];
