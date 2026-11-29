// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/bureau.ts — REST route contracts of the bureau domain. */
import * as bureau from "../bureau";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c(
    "bureau",
    "POST",
    "/api/desktop/capture",
    bureau.schemaReponseCaptureBureau,
    bureau.schemaCorpsCaptureBureau,
  ),
  c(
    "bureau",
    "POST",
    "/api/desktop/read",
    bureau.schemaReponseLectureBureau,
    bureau.schemaCorpsLectureBureau,
  ),
  c("bureau", "POST", "/api/desktop/act", bureau.schemaReponseActionBureau, bureau.schemaCorpsActionBureau),
  c(
    "bureau",
    "POST",
    "/api/desktop/launch",
    bureau.schemaReponseLancementBureau,
    bureau.schemaCorpsLancementBureau,
  ),
  c(
    "bureau",
    "POST",
    "/api/desktop/wait-window",
    bureau.schemaReponseAttenteFenetreBureau,
    bureau.schemaCorpsAttenteFenetreBureau,
  ),
  c(
    "bureau",
    "POST",
    "/api/desktop/run-automation",
    bureau.schemaReponseExecutionBureau,
    bureau.schemaCorpsExecutionBureau,
  ),
  c("bureau", "GET", "/api/desktop/run-automation/status", bureau.schemaReponseEtatExecutionBureau),
  c(
    "bureau",
    "POST",
    "/api/desktop/run-automation/stop",
    bureau.schemaReponseArretExecutionBureau,
    bureau.schemaCorpsArretExecutionBureau,
  ),
  c(
    "bureau",
    "POST",
    "/api/desktop/run-automation-matrix",
    bureau.schemaReponseMatriceBureau,
    bureau.schemaCorpsMatriceBureau,
  ),
  c(
    "bureau",
    "POST",
    "/api/desktop/locate",
    bureau.schemaReponseLocaliserBureau,
    bureau.schemaCorpsLocaliserBureau,
  ),
  c("bureau", "GET", "/api/desktop/targets", bureau.schemaReponseCiblesBureau),
  c("bureau", "GET", "/api/desktop/active-target", bureau.schemaReponseCibleActive),
  c(
    "bureau",
    "POST",
    "/api/desktop/active-target",
    bureau.schemaReponseChoixCible,
    bureau.schemaCorpsCibleActive,
  ),
  c("bureau", "GET", "/api/desktop/monitors", bureau.schemaReponseEcransBureau),
  c(
    "bureau",
    "POST",
    "/api/desktop/select-monitor",
    bureau.schemaReponseChoixEcran,
    bureau.schemaCorpsChoixEcran,
  ),
];
