// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-identite.ts — REST route contracts of the admin-identite domain. */
import * as adminIdentite from "../admin-identite";
import * as adminIdentiteOidc from "../admin-identite-oidc";
import { schemaOk } from "../commun";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("admin-identite", "GET", "/api/admin/auth", adminIdentite.schemaReglagesAuth),
  c(
    "admin-identite",
    "PUT",
    "/api/admin/auth/settings",
    adminIdentite.schemaReglagesAuth,
    adminIdentite.schemaCorpsReglagesAuth,
  ),
  c(
    "admin-identite",
    "POST",
    "/api/admin/auth/providers",
    adminIdentite.schemaReglagesAuth,
    adminIdentite.schemaCorpsCreationFournisseur,
  ),
  c(
    "admin-identite",
    "PUT",
    "/api/admin/auth/providers/:id",
    adminIdentite.schemaReglagesAuth,
    adminIdentite.schemaCorpsMajFournisseur,
  ),
  c("admin-identite", "DELETE", "/api/admin/auth/providers/:id", schemaOk),
  c(
    "admin-identite",
    "PUT",
    "/api/admin/auth/providers/:id/secret",
    adminIdentite.schemaReglagesAuth,
    adminIdentite.schemaCorpsSecretFournisseur,
  ),
  c("admin-identite", "POST", "/api/admin/auth/providers/:id/enable", adminIdentite.schemaReglagesAuth),
  c("admin-identite", "POST", "/api/admin/auth/providers/:id/disable", adminIdentite.schemaReglagesAuth),
  c(
    "admin-identite",
    "POST",
    "/api/admin/auth/providers/test",
    adminIdentite.schemaReponseEssaiFournisseur,
    adminIdentite.schemaCorpsEssaiFournisseur,
  ),
  c(
    "admin-identite",
    "POST",
    "/api/admin/auth/providers/:id/trial",
    adminIdentiteOidc.schemaReponseLancementEssai,
    adminIdentiteOidc.schemaCorpsLancementEssai,
  ),
  c(
    "admin-identite",
    "GET",
    "/api/admin/auth/providers/:id/trial",
    adminIdentiteOidc.schemaReponseDernierEssai,
  ),
];
