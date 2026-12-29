// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-base.ts — REST route contracts of the admin-base domain. */
import * as adminBase from "../admin-base";
import { contracts } from "../contrat";

export const routes = contracts("admin-base", {
  "GET /api/admin/database": adminBase.schemaReponseBase,
  "POST /api/admin/database/test": [adminBase.schemaReponseEssaiBase, adminBase.schemaCorpsCibleBase],
  "POST /api/admin/database/save": [
    adminBase.schemaReponseEnregistrementBase,
    adminBase.schemaCorpsCibleBase,
  ],
  "POST /api/admin/database/simulate": [adminBase.schemaReponseEssaiBase, adminBase.schemaCorpsCibleBase],
  "POST /api/admin/database/migrate": [adminBase.schemaReponseTacheBase, adminBase.schemaCorpsCibleBase],
  "POST /api/admin/database/sqlite": adminBase.schemaReponseTacheBase,
  "GET /api/admin/database/job": adminBase.schemaReponseTacheBase,
});
