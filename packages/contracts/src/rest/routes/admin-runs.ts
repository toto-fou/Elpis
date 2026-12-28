// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-runs.ts — REST route contracts of the admin-runs domain. */
import * as adminRuns from "../admin-runs";
import * as runs from "../runs";
import { contracts } from "../contrat";

export const routes = contracts("admin-runs", {
  "GET /api/admin/runs/accounts": adminRuns.schemaReponseExecutionsParCompte,
  "GET /api/admin/runs": adminRuns.schemaReponseExecutionsConsole,
  "GET /api/admin/runs/:run_id/timeline": runs.schemaChronologie,
  "GET /api/admin/runs/:run_id/export": runs.schemaExportExecution,
});
