// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/apparence.ts — REST route contracts of the apparence domain. */
import * as apparence from "../apparence";
import { schemaOk } from "../commun";
import { contracts } from "../contrat";

export const routes = contracts("apparence", {
  "GET /api/skins": apparence.schemaReponseSkins,
  "GET /api/skins/perso": apparence.schemaReponseListePerso,
  "POST /api/skins/perso/verifier": [apparence.schemaRapportPerso, apparence.schemaCorpsPerso],
  "POST /api/skins/perso": [apparence.schemaReponseEnregistrementPerso, apparence.schemaCorpsPerso],
  "DELETE /api/skins/perso/:skin_id": schemaOk,
});
