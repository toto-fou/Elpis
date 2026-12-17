// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/images.ts — REST route contracts of the images domain; `POST /api/images/:image_id/edit` streams NDJSON and stays out of this list (`imageEditBodySchema`, `imageEditEventSchema`). */
import * as images from "../images";
import { schemaOk } from "../commun";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("images", "GET", "/api/image/status", images.imageStatusResponseSchema),
  c("images", "GET", "/api/images", images.galleryResponseSchema),
  c("images", "GET", "/api/images/:image_id/versions", images.imageVersionsResponseSchema),
  c("images", "POST", "/api/images", images.storedImageSchema, images.imageUploadBodySchema),
  c("images", "POST", "/api/images/:image_id/keep", images.storedImageSchema),
  c("images", "DELETE", "/api/images/:image_id", schemaOk),
];
