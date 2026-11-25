// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/config.ts — REST route contracts of the config domain. */
import * as config from "../config";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("config", "GET", "/api/config", config.schemaReponseConfigCompte),
  c("config", "PUT", "/api/config", config.schemaReponseEcritureConfig, config.schemaCorpsConfigCompte),
  c("config", "GET", "/api/public-config", config.schemaReponseConfigPublique),
];
