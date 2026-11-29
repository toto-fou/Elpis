// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/runs.ts — REST route contracts of the runs domain. */
import * as runs from "../runs";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("runs", "GET", "/api/runs/:run_id", runs.schemaExecution),
  c("runs", "GET", "/api/runs/:run_id/timeline", runs.schemaChronologie),
  c("runs", "GET", "/api/runs/:run_id/export", runs.schemaExportExecution),
  c("runs", "GET", "/api/chat/:chat_id/generation-status", runs.schemaEtatGeneration),
  c("runs", "GET", "/api/chats/active-runs", runs.schemaReponseRunsActifs),
  c("runs", "POST", "/api/chat/cancel", runs.schemaReponseAnnulation, runs.schemaCorpsAnnulation),
  c(
    "runs",
    "POST",
    "/api/chat/task-cancel",
    runs.schemaReponseAnnulationTache,
    runs.schemaCorpsAnnulationTache,
  ),
  c(
    "runs",
    "POST",
    "/api/chat/reasoning-end",
    runs.schemaReponseFinRaisonnement,
    runs.schemaCorpsFinRaisonnement,
  ),
  c(
    "runs",
    "POST",
    "/api/chat/compress",
    runs.schemaReponseCompressionObsolete,
    runs.schemaCorpsCompressionObsolete,
  ),
];
