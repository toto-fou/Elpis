// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/llm.ts — REST route contracts of the llm domain. */
import * as llm from "../llm";
import { schemaOk } from "../commun";
import { contracts } from "../contrat";

export const routes = contracts("llm", {
  "GET /api/llm/connectors": llm.schemaReponseConnecteursLlm,
  "POST /api/llm/connectors": [llm.schemaReponseConnecteurCree, llm.schemaCorpsCreationConnecteurLlm],
  "PUT /api/llm/connectors/:cid": [schemaOk, llm.schemaCorpsMajConnecteurLlm],
  "DELETE /api/llm/connectors/:cid": schemaOk,
  "POST /api/llm/connectors/:cid/test": llm.schemaReponseTestConnecteurLlm,
  "GET /api/llm/connectors/:cid/models": llm.schemaReponseModelesConnecteur,
  "GET /api/llm/models": llm.schemaCatalogueModeles,
  "GET /api/llm/health": llm.schemaReponseSanteLlm,
  "POST /api/llm/models/load": [llm.schemaReponseCycleModele, llm.schemaCorpsChargementModele],
  "POST /api/llm/models/unload": [llm.schemaReponseCycleModele, llm.schemaCorpsDechargementModele],
  "POST /api/llm/infill": [llm.schemaReponseInfill, llm.schemaCorpsInfill],
});
