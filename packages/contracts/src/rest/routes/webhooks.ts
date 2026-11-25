// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/webhooks.ts — REST route contracts of the webhooks domain. */
import * as webhooks from "../webhooks";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  {
    ...c("webhooks", "POST", "/api/webhooks/routines/:routine_id", webhooks.schemaReponseWebhook),
    statut: 202,
  },
];
