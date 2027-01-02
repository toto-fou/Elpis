// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-executeurs.ts — REST route contracts of the admin-executeurs domain. */
import * as adminExecuteurs from "../admin-executeurs";
import { schemaOk } from "../commun";
import { contracts } from "../contrat";

export const routes = contracts("admin-executeurs", {
  "GET /api/admin/executors": adminExecuteurs.schemaReponseExecuteurs,
  "POST /api/admin/executors": [
    adminExecuteurs.schemaReponseExecuteursEcrits,
    adminExecuteurs.schemaCorpsExecuteurs,
  ],
  "GET /api/admin/executors/healthcheck": adminExecuteurs.schemaReponseSanteDocker,
  "GET /api/admin/executors/status": adminExecuteurs.schemaReponseEtatExecuteurs,
  "POST /api/admin/executors/network-test": [
    adminExecuteurs.networkTestReplySchema,
    adminExecuteurs.networkTestBodySchema,
  ],
  "GET /api/admin/sandbox/containers": adminExecuteurs.schemaReponseConteneurs,
  "POST /api/admin/sandbox/containers/:user_id/stop": schemaOk,
  "DELETE /api/admin/sandbox/containers/:user_id": schemaOk,
  "POST /api/admin/sandbox/gc": adminExecuteurs.schemaReponseNettoyageBacs,
  "GET /api/admin/toolhosts": adminExecuteurs.schemaReponseHotesOutils,
  "POST /api/admin/toolhosts/placements/:user_id": [
    adminExecuteurs.schemaReponsePlacement,
    adminExecuteurs.schemaCorpsPlacement,
  ],
  "POST /api/admin/toolhosts/placements/:user_id/migrate": [
    adminExecuteurs.schemaReponseMigrationPlacement,
    adminExecuteurs.schemaCorpsPlacement,
  ],
  "DELETE /api/admin/toolhosts/placements/:user_id": schemaOk,
});
