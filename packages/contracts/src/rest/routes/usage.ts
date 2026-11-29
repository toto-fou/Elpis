// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/usage.ts — REST route contracts of the usage domain. */
import * as usage from "../usage";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("usage", "GET", "/api/usage/me", usage.schemaReponseUsageMoi),
];
