// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-sauvegarde.ts — REST route contracts of the admin-sauvegarde domain. */
import * as adminSauvegarde from "../admin-sauvegarde";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c(
    "admin-sauvegarde",
    "POST",
    "/api/admin/backup/job",
    adminSauvegarde.schemaReponseDebutSauvegarde,
    adminSauvegarde.schemaCorpsTacheSauvegarde,
  ),
  c("admin-sauvegarde", "GET", "/api/admin/backup/job", adminSauvegarde.schemaReponseTacheSauvegarde),
  c(
    "admin-sauvegarde",
    "POST",
    "/api/admin/backup/job/cancel",
    adminSauvegarde.schemaReponseAnnulationSauvegarde,
  ),
  c("admin-sauvegarde", "POST", "/api/admin/restore", adminSauvegarde.schemaReponseRestauration),
  c("admin-sauvegarde", "GET", "/api/admin/backup/remote", adminSauvegarde.schemaReponseSauvegardeDistante),
  c(
    "admin-sauvegarde",
    "POST",
    "/api/admin/backup/remote",
    adminSauvegarde.schemaReponseEnregistrementSauvegarde,
    adminSauvegarde.schemaCorpsSauvegardeDistante,
  ),
  c(
    "admin-sauvegarde",
    "POST",
    "/api/admin/backup/remote/key",
    adminSauvegarde.schemaReponseCleSauvegarde,
    adminSauvegarde.schemaCorpsCleSauvegarde,
  ),
  c(
    "admin-sauvegarde",
    "POST",
    "/api/admin/backup/remote/password",
    adminSauvegarde.schemaReponseMotDePasseSauvegarde,
    adminSauvegarde.schemaCorpsMotDePasseSauvegarde,
  ),
  c(
    "admin-sauvegarde",
    "POST",
    "/api/admin/backup/remote/test",
    adminSauvegarde.schemaReponseEssaiSauvegarde,
  ),
  c(
    "admin-sauvegarde",
    "POST",
    "/api/admin/backup/remote/send",
    adminSauvegarde.schemaReponseEssaiSauvegarde,
    adminSauvegarde.schemaCorpsEnvoiSauvegarde,
  ),
];
