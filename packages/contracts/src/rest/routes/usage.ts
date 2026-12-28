// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/usage.ts — REST route contracts of the usage domain. */
import * as usage from "../usage";
import { contracts } from "../contrat";

export const routes = contracts("usage", {
  "GET /api/usage/me": usage.schemaReponseUsageMoi,
});
