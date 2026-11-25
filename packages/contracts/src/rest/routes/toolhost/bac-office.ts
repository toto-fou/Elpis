// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/toolhost/bac-office.ts — REST route contracts of the bac-office domain. */
import * as office from "../../bac-office";
import { t } from "../../contrat";
import type { ContratToolhost } from "../../contrat";

export const routes: readonly ContratToolhost[] = [
  t(
    "bac-office",
    "POST",
    "/api/sandbox/office/prepare",
    office.schemaReponsePreparerApercu,
    office.schemaCorpsPreparerApercu,
  ),
];
