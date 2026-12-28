// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/images.ts — REST route contracts of the images domain; `POST /api/images/generate` and `POST /api/images/:image_id/edit` stream NDJSON and stay out of this list (`imageGenerateBodySchema`, `imageEditBodySchema`, `imageJobEventSchema`). */
import * as images from "../images";
import { schemaOk } from "../commun";
import { contracts } from "../contrat";

export const routes = contracts("images", {
  "GET /api/image/status": images.imageStatusResponseSchema,
  "GET /api/images": images.galleryResponseSchema,
  "GET /api/images/:image_id/versions": images.imageVersionsResponseSchema,
  "POST /api/images": [images.storedImageSchema, images.imageUploadBodySchema],
  "POST /api/images/:image_id/keep": images.storedImageSchema,
  "DELETE /api/images/:image_id": schemaOk,
  "GET /api/images/video": images.videoJobResponseSchema,
  "POST /api/images/video": [images.videoJobResponseSchema, images.videoGenerateBodySchema],
  "DELETE /api/images/video": images.videoJobResponseSchema,
});
