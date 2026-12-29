// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/git.ts — REST route contracts of the git domain. */
import * as git from "../git";
import { schemaOk } from "../commun";
import { contracts } from "../contrat";

export const routes = contracts("git", {
  "GET /api/git/connectors": git.gitConnectorsResponseSchema,
  "POST /api/git/connectors": [git.gitConnectorCreatedResponseSchema, git.gitConnectorBodySchema],
  "PUT /api/git/connectors/:cid": [schemaOk, git.gitConnectorUpdateBodySchema],
  "DELETE /api/git/connectors/:cid": schemaOk,
  "GET /api/git/connectors/:cid/repos": git.gitConnectorReposResponseSchema,
  "POST /api/git/connectors/:cid/test": git.gitConnectorTestResponseSchema,
});
