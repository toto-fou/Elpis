// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-overview.ts — REST route contracts of the home page, the restart and the recent logs of the console. */
import * as overview from "../admin-overview";
import * as reglages from "../reglages";
import { contracts } from "../contrat";

export const routes = contracts("admin-overview", {
  "GET /api/admin/overview": overview.overviewSchema,
  "GET /api/admin/help": reglages.schemaReponseAide,
  "GET /api/admin/restart-status": overview.restartStatusSchema,
  "GET /api/admin/logs/recent": overview.recentLogsSchema,
});
