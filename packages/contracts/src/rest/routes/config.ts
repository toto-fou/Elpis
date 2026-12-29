// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/config.ts — REST route contracts of the config domain. */
import * as config from "../config";
import { contracts } from "../contrat";

export const routes = contracts("config", {
  "GET /api/public-config": config.schemaReponseConfigPublique,
});
