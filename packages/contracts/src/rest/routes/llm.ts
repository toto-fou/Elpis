// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/llm.ts — REST route contracts of the llm domain. */
import * as llm from "../llm";
import { schemaOk } from "../commun";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("llm", "GET", "/api/llm/connectors", llm.schemaReponseConnecteursLlm),
  c(
    "llm",
    "POST",
    "/api/llm/connectors",
    llm.schemaReponseConnecteurCree,
    llm.schemaCorpsCreationConnecteurLlm,
  ),
  c("llm", "PUT", "/api/llm/connectors/:cid", schemaOk, llm.schemaCorpsMajConnecteurLlm),
  c("llm", "DELETE", "/api/llm/connectors/:cid", schemaOk),
  c("llm", "POST", "/api/llm/connectors/:cid/test", llm.schemaReponseTestConnecteurLlm),
  c("llm", "GET", "/api/llm/connectors/:cid/models", llm.schemaReponseModelesConnecteur),
  c("llm", "GET", "/api/llm/models", llm.schemaCatalogueModeles),
  c("llm", "GET", "/api/llm/health", llm.schemaReponseSanteLlm),
  c("llm", "POST", "/api/llm/models/load", llm.schemaReponseCycleModele, llm.schemaCorpsChargementModele),
  c("llm", "POST", "/api/llm/models/unload", llm.schemaReponseCycleModele, llm.schemaCorpsDechargementModele),
  c("llm", "POST", "/api/llm/infill", llm.schemaReponseInfill, llm.schemaCorpsInfill),
  c("llm", "GET", "/api/llm/queue-status", llm.schemaReponseFileLlm),
];
