// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/apercu-bac.ts — REST route contracts of the apercu-bac domain. */
import * as bacInstantanes from "../bac-instantanes";
import { contracts } from "../contrat";

export const routes = contracts("apercu-bac", {
  "GET /api/sandbox/preview-token": bacInstantanes.schemaReponseJetonApercu,
});
