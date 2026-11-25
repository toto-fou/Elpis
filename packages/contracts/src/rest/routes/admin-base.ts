// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-base.ts — REST route contracts of the admin-base domain. */
import * as adminBase from "../admin-base";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("admin-base", "GET", "/api/admin/database", adminBase.schemaReponseBase),
  c(
    "admin-base",
    "POST",
    "/api/admin/database/test",
    adminBase.schemaReponseEssaiBase,
    adminBase.schemaCorpsCibleBase,
  ),
  c(
    "admin-base",
    "POST",
    "/api/admin/database/save",
    adminBase.schemaReponseEnregistrementBase,
    adminBase.schemaCorpsCibleBase,
  ),
  c(
    "admin-base",
    "POST",
    "/api/admin/database/simulate",
    adminBase.schemaReponseEssaiBase,
    adminBase.schemaCorpsCibleBase,
  ),
  c(
    "admin-base",
    "POST",
    "/api/admin/database/migrate",
    adminBase.schemaReponseTacheBase,
    adminBase.schemaCorpsCibleBase,
  ),
  c("admin-base", "POST", "/api/admin/database/sqlite", adminBase.schemaReponseTacheBase),
  c("admin-base", "GET", "/api/admin/database/job", adminBase.schemaReponseTacheBase),
];
