// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-sauvegarde.ts — REST route contracts of the admin-sauvegarde domain. */
import * as adminSauvegarde from "../admin-sauvegarde";
import { contracts } from "../contrat";

export const routes = contracts("admin-sauvegarde", {
  "POST /api/admin/backup/job": [
    adminSauvegarde.schemaReponseDebutSauvegarde,
    adminSauvegarde.schemaCorpsTacheSauvegarde,
  ],
  "GET /api/admin/backup/job": adminSauvegarde.schemaReponseTacheSauvegarde,
  "POST /api/admin/backup/job/cancel": adminSauvegarde.schemaReponseAnnulationSauvegarde,
  "POST /api/admin/restore": adminSauvegarde.schemaReponseRestauration,
  "GET /api/admin/backup/remote": adminSauvegarde.schemaReponseSauvegardeDistante,
  "POST /api/admin/backup/remote": [
    adminSauvegarde.schemaReponseEnregistrementSauvegarde,
    adminSauvegarde.schemaCorpsSauvegardeDistante,
  ],
  "POST /api/admin/backup/remote/key": [
    adminSauvegarde.schemaReponseCleSauvegarde,
    adminSauvegarde.schemaCorpsCleSauvegarde,
  ],
  "POST /api/admin/backup/remote/password": [
    adminSauvegarde.schemaReponseMotDePasseSauvegarde,
    adminSauvegarde.schemaCorpsMotDePasseSauvegarde,
  ],
  "POST /api/admin/backup/remote/test": [
    adminSauvegarde.schemaReponseEssaiSauvegarde,
    adminSauvegarde.schemaCorpsEssaiSauvegarde,
  ],
  "POST /api/admin/backup/remote/send": [
    adminSauvegarde.schemaReponseEssaiSauvegarde,
    adminSauvegarde.schemaCorpsEnvoiSauvegarde,
  ],
});
