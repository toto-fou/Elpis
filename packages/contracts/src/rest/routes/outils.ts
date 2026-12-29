// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/outils.ts — REST route contracts of the outils domain. */
import * as outils from "../outils";
import { contracts } from "../contrat";

export const routes = contracts("outils", {
  "POST /api/tools/extract-text": outils.schemaReponseExtractionTexte,
});
