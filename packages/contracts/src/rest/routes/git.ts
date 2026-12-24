// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/git.ts — REST route contracts of the git domain. */
import * as git from "../git";
import { schemaOk } from "../commun";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("git", "GET", "/api/git/connectors", git.gitConnectorsResponseSchema),
  c("git", "POST", "/api/git/connectors", git.gitConnectorCreatedResponseSchema, git.gitConnectorBodySchema),
  c("git", "PUT", "/api/git/connectors/:cid", schemaOk, git.gitConnectorUpdateBodySchema),
  c("git", "DELETE", "/api/git/connectors/:cid", schemaOk),
  c("git", "GET", "/api/git/connectors/:cid/repos", git.gitConnectorReposResponseSchema),
  c("git", "POST", "/api/git/connectors/:cid/test", git.gitConnectorTestResponseSchema),
];
