// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/runs.ts — REST route contracts of the runs domain. */
import * as runs from "../runs";
import { contracts } from "../contrat";

export const routes = contracts("runs", {
  "GET /api/runs/:run_id": runs.schemaExecution,
  "GET /api/runs/:run_id/timeline": runs.schemaChronologie,
  "GET /api/runs/:run_id/export": runs.schemaExportExecution,
  "GET /api/chat/:chat_id/generation-status": runs.schemaEtatGeneration,
  "GET /api/chats/active-runs": runs.schemaReponseRunsActifs,
  "POST /api/chat/cancel": [runs.schemaReponseAnnulation, runs.schemaCorpsAnnulation],
  "POST /api/chat/task-cancel": [runs.schemaReponseAnnulationTache, runs.schemaCorpsAnnulationTache],
  "POST /api/chat/reasoning-end": [runs.schemaReponseFinRaisonnement, runs.schemaCorpsFinRaisonnement],
  "POST /api/chat/compress": [runs.schemaReponseCompressionObsolete, runs.schemaCorpsCompressionObsolete],
});
