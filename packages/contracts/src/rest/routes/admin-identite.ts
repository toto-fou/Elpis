// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-identite.ts — REST route contracts of the admin-identite domain. */
import * as adminIdentite from "../admin-identite";
import * as adminIdentiteOidc from "../admin-identite-oidc";
import { schemaOk } from "../commun";
import { contracts } from "../contrat";

export const routes = contracts("admin-identite", {
  "GET /api/admin/auth": adminIdentite.schemaReglagesAuth,
  "PUT /api/admin/auth/settings": [adminIdentite.schemaReglagesAuth, adminIdentite.schemaCorpsReglagesAuth],
  "POST /api/admin/auth/providers": [
    adminIdentite.schemaReglagesAuth,
    adminIdentite.schemaCorpsCreationFournisseur,
  ],
  "PUT /api/admin/auth/providers/:id": [
    adminIdentite.schemaReglagesAuth,
    adminIdentite.schemaCorpsMajFournisseur,
  ],
  "DELETE /api/admin/auth/providers/:id": schemaOk,
  "PUT /api/admin/auth/providers/:id/secret": [
    adminIdentite.schemaReglagesAuth,
    adminIdentite.schemaCorpsSecretFournisseur,
  ],
  "POST /api/admin/auth/providers/:id/enable": adminIdentite.schemaReglagesAuth,
  "POST /api/admin/auth/providers/:id/disable": adminIdentite.schemaReglagesAuth,
  "POST /api/admin/auth/providers/test": [
    adminIdentite.schemaReponseEssaiFournisseur,
    adminIdentite.schemaCorpsEssaiFournisseur,
  ],
  "POST /api/admin/auth/providers/:id/trial": [
    adminIdentiteOidc.schemaReponseLancementEssai,
    adminIdentiteOidc.schemaCorpsLancementEssai,
  ],
  "GET /api/admin/auth/providers/:id/trial": adminIdentiteOidc.schemaReponseDernierEssai,
});
