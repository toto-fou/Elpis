// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/bac-instantanes.ts — REST route contracts of the bac-instantanes domain. */
import * as bacInstantanes from "../bac-instantanes";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("apercu-bac", "GET", "/api/sandbox/preview-token", bacInstantanes.schemaReponseJetonApercu),
];
