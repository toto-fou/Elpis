// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-config.ts — REST route contracts of the admin-config domain. */
import * as adminConfig from "../admin-config";
import { schemaOk } from "../commun";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("admin-config", "GET", "/api/admin/compression-config", adminConfig.schemaCompressionConfig),
  c(
    "admin-config",
    "POST",
    "/api/admin/compression-config",
    adminConfig.schemaCompressionConfig,
    adminConfig.schemaCorpsCompressionConfig,
  ),
  c("admin-config", "GET", "/api/admin/config-file", adminConfig.schemaReponseFichierConfig),
  c("admin-config", "POST", "/api/admin/config-file", schemaOk, adminConfig.schemaCorpsFichierConfig),
  c(
    "admin-config",
    "PATCH",
    "/api/admin/config",
    adminConfig.schemaReponseModificationConfig,
    adminConfig.schemaCorpsModificationConfig,
  ),
];
