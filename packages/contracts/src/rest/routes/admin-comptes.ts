// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-comptes.ts — REST route contracts of the admin-comptes domain. */
import * as adminComptes from "../admin-comptes";
import { schemaOk } from "../commun";
import { contracts } from "../contrat";

export const routes = contracts("admin-comptes", {
  "DELETE /api/admin/users/:target_id": adminComptes.schemaReponseSuppressionCompte,
  "POST /api/admin/users/new": [schemaOk, adminComptes.schemaCorpsCreationCompte],
  "POST /api/admin/users/:target_id/role": [
    adminComptes.schemaReponseRoleCompte,
    adminComptes.schemaCorpsRoleCompte,
  ],
  "POST /api/admin/reset-password": [schemaOk, adminComptes.schemaCorpsReinitialisationMotDePasse],
  "GET /api/admin/users-with-groups": adminComptes.schemaReponseComptesConsole,
  "POST /api/admin/users/:target_id/suspend": adminComptes.schemaReponseSuspension,
  "POST /api/admin/users/:target_id/unsuspend": schemaOk,
  "PUT /api/admin/users/:target_id/desktop-targets": [
    adminComptes.schemaReponseMachinesCompte,
    adminComptes.schemaCorpsMachinesCompte,
  ],
  "GET /api/admin/llm/engine-options": adminComptes.schemaReponseMoteursChoisissables,
  "GET /api/admin/users/:target_id/llm-access": adminComptes.schemaAccesLlmCompte,
  "PUT /api/admin/users/:target_id/llm-access": [
    adminComptes.schemaReponseAccesLlmCompteEcrit,
    adminComptes.schemaCorpsAccesLlm,
  ],
  "POST /api/admin/users/:target_id/sandbox-quota": [
    adminComptes.schemaReponseQuotaBac,
    adminComptes.schemaCorpsQuotaBac,
  ],
  "POST /api/admin/users/:target_id/network-profile": [
    adminComptes.schemaReponseProfilReseau,
    adminComptes.schemaCorpsProfilReseau,
  ],
  "GET /api/admin/users/:target_id/access": adminComptes.schemaReponseAccesCompte,
  "POST /api/admin/users/:target_id/access/revoke": adminComptes.schemaReponseRevocationAcces,
  "GET /api/admin/groups": adminComptes.schemaReponseGroupesConsole,
  "POST /api/admin/groups": [adminComptes.schemaReponseGroupeCree, adminComptes.schemaCorpsGroupe],
  "PUT /api/admin/groups/:group_id": [schemaOk, adminComptes.schemaCorpsGroupe],
  "DELETE /api/admin/groups/:group_id": schemaOk,
  "PUT /api/admin/users/:target_id/groups": [
    adminComptes.schemaReponseGroupesCompte,
    adminComptes.schemaCorpsGroupesCompte,
  ],
  "GET /api/admin/groups/:group_id/llm-access": adminComptes.schemaAccesLlmGroupe,
  "PUT /api/admin/groups/:group_id/llm-access": [
    adminComptes.schemaReponseAccesLlmGroupeEcrit,
    adminComptes.schemaCorpsAccesLlm,
  ],
  "GET /api/admin/oauth/clients": adminComptes.schemaReponseClientsOauth,
  "DELETE /api/admin/oauth/clients": schemaOk,
});
