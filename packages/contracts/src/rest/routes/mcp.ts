// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/mcp.ts — REST route contracts of the mcp domain. */
import * as mcp from "../mcp";
import { schemaOk } from "../commun";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("mcp", "DELETE", "/api/mcp/custom-servers/:name", schemaOk),
  c("mcp", "GET", "/api/mcp/categories", mcp.schemaReponseCategoriesMcp),
  c("mcp", "GET", "/api/mcp/manifest-servers", mcp.schemaReponseManifesteMcp),
  c("mcp", "GET", "/api/mcp/shared-servers", mcp.schemaReponseServeursPartages),
  c("mcp", "POST", "/api/mcp/shared-servers", mcp.schemaReponseServeurPartage, mcp.schemaCorpsServeurPartage),
  c(
    "mcp",
    "PUT",
    "/api/mcp/shared-servers/:server_id",
    mcp.schemaReponseServeurPartage,
    mcp.schemaCorpsServeurPartage,
  ),
  c("mcp", "DELETE", "/api/mcp/shared-servers/:server_id", schemaOk),
  c("mcp", "POST", "/api/mcp/test", mcp.schemaReponseTestMcp, mcp.schemaCorpsTestMcp),
];
