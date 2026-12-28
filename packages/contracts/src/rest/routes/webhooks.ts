// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/webhooks.ts — REST route contracts of the webhooks domain. */
import * as webhooks from "../webhooks";
import { contracts } from "../contrat";

export const routes = contracts("webhooks", {
  "POST /api/webhooks/routines/:routine_id": { reponse: webhooks.schemaReponseWebhook, statut: 202 },
});
