// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/rag.ts — REST route contracts of the rag domain. */
import * as rag from "../rag";
import { schemaOk } from "../commun";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("rag", "GET", "/api/rag/etat", rag.schemaReponseEtatRag),
  c("rag", "GET", "/api/rag/collections", rag.schemaReponseCollectionsRag),
  c(
    "rag",
    "POST",
    "/api/rag/collections",
    rag.schemaReponseCollectionRag,
    rag.schemaCorpsCreationCollectionRag,
  ),
  c("rag", "GET", "/api/rag/collections/:collection_id", rag.schemaReponseCollectionRag),
  c(
    "rag",
    "PATCH",
    "/api/rag/collections/:collection_id",
    rag.schemaReponseMajCollectionRag,
    rag.schemaCorpsMajCollectionRag,
  ),
  c("rag", "DELETE", "/api/rag/collections/:collection_id", schemaOk),
  c(
    "rag",
    "PUT",
    "/api/rag/collections/:collection_id/publication",
    rag.schemaReponsePublicationRag,
    rag.schemaCorpsPublicationRag,
  ),
  c(
    "rag",
    "PUT",
    "/api/rag/collections/:collection_id/masquage",
    rag.schemaReponseCollectionRag,
    rag.schemaCorpsMasquageRag,
  ),
  c("rag", "GET", "/api/rag/groupes-publication", rag.schemaReponseGroupesPublicationRag),
  c("rag", "GET", "/api/rag/collections/:collection_id/documents", rag.schemaReponseDocumentsRag),
  c("rag", "POST", "/api/rag/collections/:collection_id/documents", rag.schemaReponseDepotRag),
  c("rag", "GET", "/api/rag/collections/:collection_id/documents/:doc_id", rag.schemaReponseDocumentRag),
  c(
    "rag",
    "POST",
    "/api/rag/collections/:collection_id/import-sandbox",
    rag.schemaReponseDepotRag,
    rag.schemaCorpsImportSandboxRag,
  ),
  c("rag", "DELETE", "/api/rag/collections/:collection_id/documents/:doc_id", schemaOk),
  c(
    "rag",
    "POST",
    "/api/rag/collections/:collection_id/reindexer",
    rag.schemaReponseReindexationRag,
    rag.schemaCorpsReindexationRag,
  ),
  c("rag", "POST", "/api/rag/collections/:collection_id/vider", rag.schemaReponseViderRag),
  c("rag", "GET", "/api/rag/travaux", rag.schemaReponseTravauxRag),
  c("rag", "POST", "/api/rag/travaux/:job_id/suspendre", rag.schemaReponseTravailRag),
  c("rag", "POST", "/api/rag/travaux/:job_id/reprendre", rag.schemaReponseTravailRag),
  c("rag", "POST", "/api/rag/travaux/:job_id/annuler", rag.schemaReponseTravailRag),
  c(
    "rag",
    "POST",
    "/api/rag/collections/:collection_id/recherche",
    rag.schemaReponseRechercheRag,
    rag.schemaCorpsRechercheRag,
  ),
  c(
    "rag",
    "GET",
    "/api/rag/collections/:collection_id/documents/:doc_id/passages",
    rag.schemaReponsePassagesDocumentRag,
  ),
  c(
    "rag",
    "POST",
    "/api/rag/collections/:collection_id/documents/:doc_id/localiser",
    rag.schemaReponseLocalisationRag,
    rag.schemaCorpsLocalisationRag,
  ),
];
