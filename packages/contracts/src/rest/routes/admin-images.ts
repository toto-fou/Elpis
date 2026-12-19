// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-images.ts — REST route contracts of the admin-images domain. */
import * as adminImages from "../admin-images";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c(
    "admin-images",
    "POST",
    "/api/admin/image/test",
    adminImages.schemaReponseEssaiImages,
    adminImages.schemaCorpsEssaiImages,
  ),
  c(
    "admin-images",
    "POST",
    "/api/admin/video/test",
    adminImages.schemaReponseEssaiImages,
    adminImages.schemaCorpsEssaiImages,
  ),
  c(
    "admin-images",
    "POST",
    "/api/admin/image/models",
    adminImages.schemaReponseModelesImages,
    adminImages.schemaCorpsEssaiImages,
  ),
  c("admin-images", "GET", "/api/admin/image/key", adminImages.schemaEtatCleImages),
  c(
    "admin-images",
    "PUT",
    "/api/admin/image/key",
    adminImages.schemaReponseCleImages,
    adminImages.schemaCorpsCleImages,
  ),
];
