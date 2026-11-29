// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/images.ts — REST route contracts of the images domain. */
import * as images from "../images";
import { schemaOk } from "../commun";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("images", "GET", "/api/image/status", images.schemaReponseEtatImages),
  c("images", "GET", "/api/images", images.schemaReponseGalerieImages),
  c("images", "DELETE", "/api/images/:image_id", schemaOk),
];
