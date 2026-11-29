// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/toolhost/bac-instantanes.ts — REST route contracts of the bac-instantanes domain. */
import * as instantanes from "../../bac-instantanes";
import { schemaOk } from "../../commun";
import { flux, t } from "../../contrat";
import type { ContratToolhost } from "../../contrat";

export const routes: readonly ContratToolhost[] = [
  t("bac-instantanes", "GET", "/api/sandbox/me", instantanes.schemaReponseBacMoi),
  t(
    "bac-instantanes",
    "POST",
    "/api/sandbox/me",
    instantanes.schemaReponseChoixBac,
    instantanes.schemaCorpsBacMoi,
  ),
  t("bac-instantanes", "POST", "/api/sandbox/me/restart", instantanes.schemaReponseRedemarrageBac),
  t("bac-instantanes", "DELETE", "/api/sandbox/me", schemaOk),
  t("bac-instantanes", "GET", "/api/sandbox/snapshots", instantanes.schemaReponseInstantanes),
  flux(
    "bac-instantanes",
    "/api/sandbox/snapshots/create",
    instantanes.schemaEvenementInstantane,
    instantanes.schemaCorpsCreerInstantane,
  ),
  flux("bac-instantanes", "/api/sandbox/snapshots/:snap_id/restore", instantanes.schemaEvenementInstantane),
  t("bac-instantanes", "DELETE", "/api/sandbox/snapshots/restore-marker", schemaOk),
  t(
    "bac-instantanes",
    "DELETE",
    "/api/sandbox/snapshots/:snap_id",
    instantanes.schemaReponseSupprimerInstantane,
  ),
];
