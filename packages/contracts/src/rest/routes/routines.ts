// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/routines.ts — REST route contracts of the routines domain. */
import * as routines from "../routines";
import { schemaOk } from "../commun";
import { contracts } from "../contrat";

export const routes = contracts("routines", {
  "GET /api/routines": routines.routinesResponseSchema,
  "POST /api/routines": [routines.routineCreatedSchema, routines.routineBodySchema],
  "GET /api/routines/:routine_id": routines.routineSchema,
  "PUT /api/routines/:routine_id": [schemaOk, routines.routineUpdateBodySchema],
  "POST /api/routines/:routine_id/enable": routines.routineEnabledSchema,
  "POST /api/routines/:routine_id/disable": routines.routineEnabledSchema,
  "DELETE /api/routines/:routine_id": schemaOk,
  "POST /api/routines/:routine_id/run-now": routines.routineLaunchSchema,
  "GET /api/routines/:routine_id/runs": routines.routineRunsResponseSchema,
  "POST /api/routines/:routine_id/runs/:run_id/stop": routines.runStopSchema,
  "POST /api/routines/:routine_id/webhook/rotate": routines.webhookRotationSchema,
  "POST /api/routines/:routine_id/webhook/disable": routines.webhookDisabledSchema,
  "POST /api/routines/:routine_id/webhook/filter": [
    routines.webhookFilterResponseSchema,
    routines.webhookFilterBodySchema,
  ],
});
