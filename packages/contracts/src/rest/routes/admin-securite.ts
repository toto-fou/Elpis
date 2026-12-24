// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-securite.ts — REST route contracts of the admin-securite domain. */
import * as adminSecurity from "../admin-securite";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("admin-securite", "GET", "/api/admin/security/sessions", adminSecurity.schemaConsoleSessionsResponse),
  c(
    "admin-securite",
    "POST",
    "/api/admin/security/sessions/revoke-all",
    adminSecurity.schemaGlobalRevocationResponse,
  ),
  c(
    "admin-securite",
    "POST",
    "/api/admin/security/sessions/revoke-user/:user_id",
    adminSecurity.schemaAccountRevocationResponse,
  ),
  c("admin-securite", "GET", "/api/admin/security/https", adminSecurity.schemaHttpsStatusResponse),
  c(
    "admin-securite",
    "POST",
    "/api/admin/security/https",
    adminSecurity.schemaHttpsToggleResponse,
    adminSecurity.schemaHttpsBody,
  ),
  c(
    "admin-securite",
    "POST",
    "/api/admin/security/listen",
    adminSecurity.schemaListenResponse,
    adminSecurity.schemaListenBody,
  ),
];
