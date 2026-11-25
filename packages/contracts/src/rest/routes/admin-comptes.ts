// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-comptes.ts — REST route contracts of the admin-comptes domain. */
import * as adminComptes from "../admin-comptes";
import { schemaOk } from "../commun";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("admin-comptes", "DELETE", "/api/admin/users/:target_id", adminComptes.schemaReponseSuppressionCompte),
  c("admin-comptes", "POST", "/api/admin/users/new", schemaOk, adminComptes.schemaCorpsCreationCompte),
  c(
    "admin-comptes",
    "POST",
    "/api/admin/users/:target_id/role",
    adminComptes.schemaReponseRoleCompte,
    adminComptes.schemaCorpsRoleCompte,
  ),
  c(
    "admin-comptes",
    "POST",
    "/api/admin/reset-password",
    schemaOk,
    adminComptes.schemaCorpsReinitialisationMotDePasse,
  ),
  c("admin-comptes", "GET", "/api/admin/users-with-groups", adminComptes.schemaReponseComptesConsole),
  c("admin-comptes", "POST", "/api/admin/users/:target_id/suspend", adminComptes.schemaReponseSuspension),
  c("admin-comptes", "POST", "/api/admin/users/:target_id/unsuspend", schemaOk),
  c(
    "admin-comptes",
    "PUT",
    "/api/admin/users/:target_id/desktop-targets",
    adminComptes.schemaReponseMachinesCompte,
    adminComptes.schemaCorpsMachinesCompte,
  ),
  c("admin-comptes", "GET", "/api/admin/llm/engine-options", adminComptes.schemaReponseMoteursChoisissables),
  c("admin-comptes", "GET", "/api/admin/users/:target_id/llm-access", adminComptes.schemaAccesLlmCompte),
  c(
    "admin-comptes",
    "PUT",
    "/api/admin/users/:target_id/llm-access",
    adminComptes.schemaReponseAccesLlmCompteEcrit,
    adminComptes.schemaCorpsAccesLlm,
  ),
  c(
    "admin-comptes",
    "POST",
    "/api/admin/users/:target_id/sandbox-quota",
    adminComptes.schemaReponseQuotaBac,
    adminComptes.schemaCorpsQuotaBac,
  ),
  c(
    "admin-comptes",
    "POST",
    "/api/admin/users/:target_id/network-profile",
    adminComptes.schemaReponseProfilReseau,
    adminComptes.schemaCorpsProfilReseau,
  ),
  c("admin-comptes", "GET", "/api/admin/users/:target_id/access", adminComptes.schemaReponseAccesCompte),
  c(
    "admin-comptes",
    "POST",
    "/api/admin/users/:target_id/access/revoke",
    adminComptes.schemaReponseRevocationAcces,
  ),
  c("admin-comptes", "GET", "/api/admin/groups", adminComptes.schemaReponseGroupesConsole),
  c(
    "admin-comptes",
    "POST",
    "/api/admin/groups",
    adminComptes.schemaReponseGroupeCree,
    adminComptes.schemaCorpsGroupe,
  ),
  c("admin-comptes", "PUT", "/api/admin/groups/:group_id", schemaOk, adminComptes.schemaCorpsGroupe),
  c("admin-comptes", "DELETE", "/api/admin/groups/:group_id", schemaOk),
  c(
    "admin-comptes",
    "PUT",
    "/api/admin/users/:target_id/groups",
    adminComptes.schemaReponseGroupesCompte,
    adminComptes.schemaCorpsGroupesCompte,
  ),
  c("admin-comptes", "GET", "/api/admin/groups/:group_id/llm-access", adminComptes.schemaAccesLlmGroupe),
  c(
    "admin-comptes",
    "PUT",
    "/api/admin/groups/:group_id/llm-access",
    adminComptes.schemaReponseAccesLlmGroupeEcrit,
    adminComptes.schemaCorpsAccesLlm,
  ),
  c("admin-comptes", "GET", "/api/admin/oauth/clients", adminComptes.schemaReponseClientsOauth),
  c("admin-comptes", "DELETE", "/api/admin/oauth/clients", schemaOk),
];
