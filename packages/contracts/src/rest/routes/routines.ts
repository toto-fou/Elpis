// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/routines.ts — REST route contracts of the routines domain. */
import * as routines from "../routines";
import { schemaOk } from "../commun";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("routines", "GET", "/api/routines", routines.routinesResponseSchema),
  c("routines", "POST", "/api/routines", routines.routineCreatedSchema, routines.routineBodySchema),
  c("routines", "GET", "/api/routines/:routine_id", routines.routineSchema),
  c("routines", "PUT", "/api/routines/:routine_id", schemaOk, routines.routineUpdateBodySchema),
  c("routines", "POST", "/api/routines/:routine_id/enable", routines.routineEnabledSchema),
  c("routines", "POST", "/api/routines/:routine_id/disable", routines.routineEnabledSchema),
  c("routines", "DELETE", "/api/routines/:routine_id", schemaOk),
  c("routines", "POST", "/api/routines/:routine_id/run-now", routines.routineLaunchSchema),
  c("routines", "GET", "/api/routines/:routine_id/runs", routines.routineRunsResponseSchema),
  c("routines", "POST", "/api/routines/:routine_id/runs/:run_id/stop", routines.runStopSchema),
  c("routines", "POST", "/api/routines/:routine_id/webhook/rotate", routines.webhookRotationSchema),
  c("routines", "POST", "/api/routines/:routine_id/webhook/disable", routines.webhookDisabledSchema),
  c(
    "routines",
    "POST",
    "/api/routines/:routine_id/webhook/filter",
    routines.webhookFilterResponseSchema,
    routines.webhookFilterBodySchema,
  ),
];
