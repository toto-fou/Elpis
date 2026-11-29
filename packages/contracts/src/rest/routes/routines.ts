// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/routines.ts — REST route contracts of the routines domain. */
import * as routines from "../routines";
import { schemaOk } from "../commun";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("routines", "GET", "/api/routines", routines.schemaReponseRoutines),
  c("routines", "POST", "/api/routines", routines.schemaReponseRoutineCreee, routines.schemaCorpsRoutine),
  c("routines", "GET", "/api/routines/:routine_id", routines.schemaRoutine),
  c("routines", "PUT", "/api/routines/:routine_id", schemaOk, routines.schemaCorpsMajRoutine),
  c("routines", "POST", "/api/routines/:routine_id/enable", routines.schemaReponseActivationRoutine),
  c("routines", "POST", "/api/routines/:routine_id/disable", routines.schemaReponseActivationRoutine),
  c("routines", "DELETE", "/api/routines/:routine_id", schemaOk),
  c("routines", "POST", "/api/routines/:routine_id/run-now", routines.schemaReponseLancementRoutine),
  c("routines", "GET", "/api/routines/:routine_id/runs", routines.schemaReponseRunsRoutine),
  c("routines", "POST", "/api/routines/:routine_id/runs/:run_id/stop", routines.schemaReponseArretRun),
  c("routines", "POST", "/api/routines/:routine_id/webhook/rotate", routines.schemaReponseRotationWebhook),
  c(
    "routines",
    "POST",
    "/api/routines/:routine_id/webhook/disable",
    routines.schemaReponseDesactivationWebhook,
  ),
  c(
    "routines",
    "POST",
    "/api/routines/:routine_id/webhook/filter",
    routines.schemaReponseFiltreWebhook,
    routines.schemaCorpsFiltreWebhook,
  ),
];
