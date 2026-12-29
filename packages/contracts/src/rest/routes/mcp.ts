// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/mcp.ts — REST route contracts of the mcp domain. */
import * as mcp from "../mcp";
import { schemaOk } from "../commun";
import { contracts } from "../contrat";

export const routes = contracts("mcp", {
  "GET /api/mcp/categories": mcp.schemaReponseCategoriesMcp,
  "GET /api/mcp/manifest-servers": mcp.schemaReponseManifesteMcp,
  "GET /api/mcp/shared-servers": mcp.schemaReponseServeursPartages,
  "POST /api/mcp/shared-servers": [mcp.schemaReponseServeurPartage, mcp.schemaCorpsServeurPartage],
  "PUT /api/mcp/shared-servers/:server_id": [mcp.schemaReponseServeurPartage, mcp.schemaCorpsServeurPartage],
  "DELETE /api/mcp/shared-servers/:server_id": schemaOk,
  "POST /api/mcp/test": [mcp.schemaReponseTestMcp, mcp.schemaCorpsTestMcp],
});
