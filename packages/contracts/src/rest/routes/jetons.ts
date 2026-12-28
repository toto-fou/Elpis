// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/jetons.ts — REST route contracts of the jetons domain. */
import * as jetons from "../jetons";
import { schemaOk } from "../commun";
import { contracts } from "../contrat";

export const routes = contracts("jetons", {
  "GET /api/oauth/grants": jetons.schemaReponseAutorisationsOauth,
  "DELETE /api/oauth/grants/:grant_id": schemaOk,
  "GET /api/tokens": jetons.schemaReponseJetons,
  "POST /api/tokens": [jetons.schemaReponseJetonCree, jetons.schemaCorpsCreationJeton],
  "POST /api/tokens/:token_id/regenerate": jetons.schemaReponseJetonCree,
  "GET /api/tokens/schema/:family": jetons.schemaReponseSchemaFamille,
  "DELETE /api/tokens/:token_id": schemaOk,
});
