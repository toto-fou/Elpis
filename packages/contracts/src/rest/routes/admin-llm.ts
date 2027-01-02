// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-llm.ts — REST route contracts of the admin-llm domain. */
import * as adminLlm from "../admin-llm";
import * as llm from "../llm";
import { schemaOk } from "../commun";
import { contracts } from "../contrat";

export const routes = contracts("admin-llm", {
  "GET /api/admin/llm/connectors": adminLlm.schemaReponseConnecteursPartages,
  "POST /api/admin/llm/connectors": [llm.schemaReponseConnecteurCree, adminLlm.schemaCorpsConnecteurPartage],
  "PUT /api/admin/llm/connectors/:cid": [schemaOk, adminLlm.schemaCorpsMajConnecteurPartage],
  "DELETE /api/admin/llm/connectors/:cid": schemaOk,
  "POST /api/admin/llm/probe": [adminLlm.schemaReponseSondeMoteur, adminLlm.schemaCorpsSondeMoteur],
  "GET /api/admin/llm-traffic": adminLlm.schemaReponseTraficLlm,
  "GET /api/admin/llm-traffic/:call_id([0-9]+)": adminLlm.schemaDetailEchangeLlm,
  "DELETE /api/admin/llm-traffic": adminLlm.schemaReponseEffacementTrafic,
});
