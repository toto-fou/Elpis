// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-identite-oidc.ts — REST route contracts of the admin-identite-oidc domain. */
import * as adminIdentiteOidc from "../admin-identite-oidc";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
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
