// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-securite.ts — REST route contracts of the admin-securite domain. */
import * as adminSecurite from "../admin-securite";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("admin-securite", "GET", "/api/admin/security/sessions", adminSecurite.schemaReponseSessionsConsole),
  c(
    "admin-securite",
    "POST",
    "/api/admin/security/sessions/revoke-all",
    adminSecurite.schemaReponseRevocationGlobale,
  ),
  c(
    "admin-securite",
    "POST",
    "/api/admin/security/sessions/revoke-user/:user_id",
    adminSecurite.schemaReponseRevocationCompte,
  ),
  c("admin-securite", "GET", "/api/admin/security/https", adminSecurite.schemaReponseEtatHttps),
  c(
    "admin-securite",
    "POST",
    "/api/admin/security/https",
    adminSecurite.schemaReponseBasculeHttps,
    adminSecurite.schemaCorpsHttps,
  ),
  c(
    "admin-securite",
    "POST",
    "/api/admin/security/listen",
    adminSecurite.schemaReponseEcoute,
    adminSecurite.schemaCorpsEcoute,
  ),
];
