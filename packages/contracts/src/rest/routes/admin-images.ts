// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-images.ts — REST route contracts of the admin-images domain. */
import * as adminImages from "../admin-images";
import { contracts } from "../contrat";

export const routes = contracts("admin-images", {
  "POST /api/admin/image/test": [adminImages.schemaReponseEssaiImages, adminImages.schemaCorpsEssaiImages],
  "POST /api/admin/video/test": [adminImages.schemaReponseEssaiImages, adminImages.schemaCorpsEssaiImages],
  "POST /api/admin/image/models": [
    adminImages.schemaReponseModelesImages,
    adminImages.schemaCorpsEssaiImages,
  ],
  "GET /api/admin/image/key": adminImages.schemaEtatCleImages,
  "PUT /api/admin/image/key": [adminImages.schemaReponseCleImages, adminImages.schemaCorpsCleImages],
});
