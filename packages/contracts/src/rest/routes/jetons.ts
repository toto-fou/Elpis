// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/jetons.ts — REST route contracts of the jetons domain. */
import * as jetons from "../jetons";
import { schemaOk } from "../commun";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("jetons", "GET", "/api/oauth/grants", jetons.schemaReponseAutorisationsOauth),
  c("jetons", "DELETE", "/api/oauth/grants/:grant_id", schemaOk),
  c("jetons", "GET", "/api/tokens", jetons.schemaReponseJetons),
  c("jetons", "POST", "/api/tokens", jetons.schemaReponseJetonCree, jetons.schemaCorpsCreationJeton),
  c("jetons", "POST", "/api/tokens/:token_id/regenerate", jetons.schemaReponseJetonCree),
  c("jetons", "GET", "/api/tokens/schema/:family", jetons.schemaReponseSchemaFamille),
  c("jetons", "DELETE", "/api/tokens/:token_id", schemaOk),
];
