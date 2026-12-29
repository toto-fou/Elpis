// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-skins.ts — REST route contracts of the admin-skins domain. */
import * as adminSkins from "../admin-skins";
import { contracts } from "../contrat";

export const routes = contracts("admin-skins", {
  "GET /api/admin/skins": adminSkins.schemaReponseSkinsConsole,
  "PUT /api/admin/skins": [adminSkins.schemaReponseSkinsConsole, adminSkins.schemaCorpsEtatSkins],
  "POST /api/admin/skins/import": adminSkins.schemaReponseSkinEcrit,
  "POST /api/admin/skins": [adminSkins.schemaReponseSkinEcrit, adminSkins.schemaCorpsSkinEditeur],
  "GET /api/admin/skins/:skin_id": adminSkins.schemaDetailSkin,
  "DELETE /api/admin/skins/:skin_id": adminSkins.schemaReponseSkinSupprime,
});
