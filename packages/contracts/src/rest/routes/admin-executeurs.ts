// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-executeurs.ts — REST route contracts of the admin-executeurs domain. */
import * as adminExecuteurs from "../admin-executeurs";
import { schemaOk } from "../commun";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("admin-executeurs", "GET", "/api/admin/executors", adminExecuteurs.schemaReponseExecuteurs),
  c(
    "admin-executeurs",
    "POST",
    "/api/admin/executors",
    adminExecuteurs.schemaReponseExecuteursEcrits,
    adminExecuteurs.schemaCorpsExecuteurs,
  ),
  c("admin-executeurs", "GET", "/api/admin/executors/healthcheck", adminExecuteurs.schemaReponseSanteDocker),
  c("admin-executeurs", "GET", "/api/admin/executors/status", adminExecuteurs.schemaReponseEtatExecuteurs),
  // Propre au TS : sous-agents (lecture seule par type, sous-agents simultanés), section `agents` de config.json.
  c("admin-executeurs", "GET", "/api/admin/sandbox/containers", adminExecuteurs.schemaReponseConteneurs),
  c("admin-executeurs", "POST", "/api/admin/sandbox/containers/:user_id/stop", schemaOk),
  c("admin-executeurs", "DELETE", "/api/admin/sandbox/containers/:user_id", schemaOk),
  c("admin-executeurs", "POST", "/api/admin/sandbox/gc", adminExecuteurs.schemaReponseNettoyageBacs),
  c("admin-executeurs", "GET", "/api/admin/toolhosts", adminExecuteurs.schemaReponseHotesOutils),
  c(
    "admin-executeurs",
    "POST",
    "/api/admin/toolhosts/placements/:user_id",
    adminExecuteurs.schemaReponsePlacement,
    adminExecuteurs.schemaCorpsPlacement,
  ),
  c(
    "admin-executeurs",
    "POST",
    "/api/admin/toolhosts/placements/:user_id/migrate",
    adminExecuteurs.schemaReponseMigrationPlacement,
    adminExecuteurs.schemaCorpsPlacement,
  ),
  c("admin-executeurs", "DELETE", "/api/admin/toolhosts/placements/:user_id", schemaOk),
];
