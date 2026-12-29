// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/toolhost/bac-office.ts — REST route contracts of the bac-office domain. */
import * as office from "../../bac-office";
import { contracts } from "../../contrat";

export const routes = contracts("bac-office", {
  "POST /api/sandbox/office/prepare": [office.schemaReponsePreparerApercu, office.schemaCorpsPreparerApercu],
});
