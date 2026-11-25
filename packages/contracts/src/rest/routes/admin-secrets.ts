// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-secrets.ts — REST route contracts of the admin-secrets domain. */
import * as secrets from "../secrets";
import { schemaOk } from "../commun";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("admin-secrets", "GET", "/api/admin/secrets", secrets.schemaReponseSecrets),
  c(
    "admin-secrets",
    "POST",
    "/api/admin/secrets/:secret_id/rotate",
    secrets.schemaReponseSecret,
    secrets.schemaCorpsRotationSecret,
  ),
  c("admin-secrets", "DELETE", "/api/admin/secrets/:secret_id", schemaOk),
];
