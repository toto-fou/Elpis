// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-skins.ts — REST route contracts of the admin-skins domain. */
import * as adminSkins from "../admin-skins";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("admin-skins", "GET", "/api/admin/skins", adminSkins.schemaReponseSkinsConsole),
  c(
    "admin-skins",
    "PUT",
    "/api/admin/skins",
    adminSkins.schemaReponseSkinsConsole,
    adminSkins.schemaCorpsEtatSkins,
  ),
  c("admin-skins", "POST", "/api/admin/skins/import", adminSkins.schemaReponseSkinEcrit),
  c(
    "admin-skins",
    "POST",
    "/api/admin/skins",
    adminSkins.schemaReponseSkinEcrit,
    adminSkins.schemaCorpsSkinEditeur,
  ),
  c("admin-skins", "GET", "/api/admin/skins/:skin_id", adminSkins.schemaDetailSkin),
  c("admin-skins", "DELETE", "/api/admin/skins/:skin_id", adminSkins.schemaReponseSkinSupprime),
];
