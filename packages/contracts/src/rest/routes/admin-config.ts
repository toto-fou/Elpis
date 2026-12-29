// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-config.ts — REST route contracts of the admin-config domain. */
import * as adminConfig from "../admin-config";
import { schemaOk } from "../commun";
import { contracts } from "../contrat";

export const routes = contracts("admin-config", {
  "GET /api/admin/compression-config": adminConfig.schemaCompressionConfig,
  "POST /api/admin/compression-config": [
    adminConfig.schemaCompressionConfig,
    adminConfig.schemaCorpsCompressionConfig,
  ],
  "GET /api/admin/config-file": adminConfig.schemaReponseFichierConfig,
  "POST /api/admin/config-file": [schemaOk, adminConfig.schemaCorpsFichierConfig],
  "PATCH /api/admin/config": [
    adminConfig.schemaReponseModificationConfig,
    adminConfig.schemaCorpsModificationConfig,
  ],
});
