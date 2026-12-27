// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/apercu-bac.ts — REST route contracts of the apercu-bac domain. */
import * as bacInstantanes from "../bac-instantanes";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("apercu-bac", "GET", "/api/sandbox/preview-token", bacInstantanes.schemaReponseJetonApercu),
  c(
    "apercu-bac",
    "POST",
    "/api/web-preview/open",
    bacInstantanes.webPreviewReplySchema,
    bacInstantanes.webPreviewBodySchema,
  ),
];
