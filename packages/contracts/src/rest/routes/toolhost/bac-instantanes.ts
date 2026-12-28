// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/toolhost/bac-instantanes.ts — REST route contracts of the bac-instantanes domain. */
import * as instantanes from "../../bac-instantanes";
import { schemaOk } from "../../commun";
import { contracts } from "../../contrat";

export const routes = contracts("bac-instantanes", {
  "GET /api/sandbox/me": instantanes.schemaReponseBacMoi,
  "POST /api/sandbox/me": [instantanes.schemaReponseChoixBac, instantanes.schemaCorpsBacMoi],
  "POST /api/sandbox/me/restart": instantanes.schemaReponseRedemarrageBac,
  "DELETE /api/sandbox/me": schemaOk,
  "GET /api/sandbox/snapshots": instantanes.schemaReponseInstantanes,
  "POST /api/sandbox/snapshots/create": {
    reponse: null,
    corps: instantanes.schemaCorpsCreerInstantane,
    flux: instantanes.schemaEvenementInstantane,
  },
  "POST /api/sandbox/snapshots/:snap_id/restore": {
    reponse: null,
    flux: instantanes.schemaEvenementInstantane,
  },
  "DELETE /api/sandbox/snapshots/restore-marker": schemaOk,
  "DELETE /api/sandbox/snapshots/:snap_id": instantanes.schemaReponseSupprimerInstantane,
});
