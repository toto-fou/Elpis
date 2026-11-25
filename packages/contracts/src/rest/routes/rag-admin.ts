// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/rag-admin.ts — REST route contracts of the rag-admin domain. */
import * as ragAdmin from "../rag-admin";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("rag-admin", "GET", "/api/admin/rag/etat", ragAdmin.schemaReponseEtatAdminRag),
  c(
    "rag-admin",
    "POST",
    "/api/admin/rag/essai/:service",
    ragAdmin.schemaReponseEssaiServiceRag,
    ragAdmin.schemaCorpsEssaiServiceRag,
  ),
  c("rag-admin", "GET", "/api/admin/rag/collections", ragAdmin.schemaReponseCollectionsAdminRag),
  c(
    "rag-admin",
    "DELETE",
    "/api/admin/rag/collections/:collection_id",
    ragAdmin.schemaReponseSuppressionAdminRag,
    ragAdmin.schemaCorpsSuppressionAdminRag,
  ),
  c("rag-admin", "GET", "/api/admin/rag/comptes", ragAdmin.schemaReponseComptesRag),
  c(
    "rag-admin",
    "PUT",
    "/api/admin/rag/comptes/:user_id/quota",
    ragAdmin.schemaReponseQuotaCompteRag,
    ragAdmin.schemaCorpsQuotaCompteRag,
  ),
  c("rag-admin", "GET", "/api/admin/rag/reindexation", ragAdmin.schemaReponseReindexationGlobaleRag),
  c(
    "rag-admin",
    "POST",
    "/api/admin/rag/reindexer",
    ragAdmin.schemaReponseReindexerToutRag,
    ragAdmin.schemaCorpsReindexerToutRag,
  ),
  c("rag-admin", "GET", "/api/admin/rag/travaux", ragAdmin.schemaReponseTravauxAdminRag),
  c("rag-admin", "POST", "/api/admin/rag/travaux/:job_id/suspendre", ragAdmin.schemaReponseTravailAdminRag),
  c("rag-admin", "POST", "/api/admin/rag/travaux/:job_id/reprendre", ragAdmin.schemaReponseTravailAdminRag),
  c("rag-admin", "POST", "/api/admin/rag/travaux/:job_id/annuler", ragAdmin.schemaReponseTravailAdminRag),
];
