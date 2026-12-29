// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-securite.ts — REST route contracts of the admin-securite domain. */
import * as adminSecurity from "../admin-securite";
import { contracts } from "../contrat";

export const routes = contracts("admin-securite", {
  "GET /api/admin/security/sessions": adminSecurity.schemaConsoleSessionsResponse,
  "POST /api/admin/security/sessions/revoke-all": adminSecurity.schemaGlobalRevocationResponse,
  "POST /api/admin/security/sessions/revoke-user/:user_id": adminSecurity.schemaAccountRevocationResponse,
  "GET /api/admin/security/https": adminSecurity.schemaHttpsStatusResponse,
  "POST /api/admin/security/https": [adminSecurity.schemaHttpsToggleResponse, adminSecurity.schemaHttpsBody],
  "POST /api/admin/security/listen": [adminSecurity.schemaListenResponse, adminSecurity.schemaListenBody],
});
