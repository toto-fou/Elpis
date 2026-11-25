// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/outils.ts — REST route contracts of the outils domain. */
import * as outils from "../outils";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("outils", "POST", "/api/tools/extract-text", outils.schemaReponseExtractionTexte),
];
