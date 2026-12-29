// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-secrets.ts — REST route contracts of the admin-secrets domain. */
import * as secrets from "../secrets";
import { schemaOk } from "../commun";
import { contracts } from "../contrat";

export const routes = contracts("admin-secrets", {
  "GET /api/admin/secrets": secrets.schemaReponseSecrets,
  "POST /api/admin/secrets/:secret_id/rotate": [
    secrets.schemaReponseSecret,
    secrets.schemaCorpsRotationSecret,
  ],
  "DELETE /api/admin/secrets/:secret_id": schemaOk,
});
