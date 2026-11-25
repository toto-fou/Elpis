// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/apparence.ts — REST route contracts of the apparence domain. */
import * as apparence from "../apparence";
import { schemaOk } from "../commun";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("apparence", "GET", "/api/skins", apparence.schemaReponseSkins),
  c("apparence", "GET", "/api/skins/perso", apparence.schemaReponseListePerso),
  c(
    "apparence",
    "POST",
    "/api/skins/perso/verifier",
    apparence.schemaRapportPerso,
    apparence.schemaCorpsPerso,
  ),
  c(
    "apparence",
    "POST",
    "/api/skins/perso",
    apparence.schemaReponseEnregistrementPerso,
    apparence.schemaCorpsPerso,
  ),
  c("apparence", "DELETE", "/api/skins/perso/:skin_id", schemaOk),
];
