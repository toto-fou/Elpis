// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-runs.ts — REST route contracts of the admin-runs domain. */
import * as adminRuns from "../admin-runs";
import * as runs from "../runs";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("admin-runs", "GET", "/api/admin/runs/accounts", adminRuns.schemaReponseExecutionsParCompte),
  c("admin-runs", "GET", "/api/admin/runs", adminRuns.schemaReponseExecutionsConsole),
  c("admin-runs", "GET", "/api/admin/runs/:run_id/timeline", runs.schemaChronologie),
  c("admin-runs", "GET", "/api/admin/runs/:run_id/export", runs.schemaExportExecution),
];
