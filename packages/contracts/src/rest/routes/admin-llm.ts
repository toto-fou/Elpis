// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-llm.ts — REST route contracts of the admin-llm domain. */
import * as adminLlm from "../admin-llm";
import * as llm from "../llm";
import { schemaOk } from "../commun";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("admin-llm", "GET", "/api/admin/llm/connectors", adminLlm.schemaReponseConnecteursPartages),
  c(
    "admin-llm",
    "POST",
    "/api/admin/llm/connectors",
    llm.schemaReponseConnecteurCree,
    adminLlm.schemaCorpsConnecteurPartage,
  ),
  c("admin-llm", "PUT", "/api/admin/llm/connectors/:cid", schemaOk, adminLlm.schemaCorpsMajConnecteurPartage),
  c("admin-llm", "DELETE", "/api/admin/llm/connectors/:cid", schemaOk),
  c("admin-llm", "POST", "/api/admin/llm/connectors/:cid/test", llm.schemaReponseTestConnecteurLlm),
  c("admin-llm", "GET", "/api/admin/llm/allowed-providers", adminLlm.schemaReponseFournisseursAutorises),
  c(
    "admin-llm",
    "PUT",
    "/api/admin/llm/allowed-providers",
    adminLlm.schemaReponseFournisseursEcrits,
    adminLlm.schemaCorpsFournisseursAutorises,
  ),
  c("admin-llm", "GET", "/api/admin/llm/engine", adminLlm.schemaReponseRapportMoteur),
  c("admin-llm", "POST", "/api/admin/llm/engine/test", adminLlm.schemaReponseRapportMoteur),
  c("admin-llm", "GET", "/api/admin/llm-capabilities", adminLlm.schemaReponseCapacitesLlm),
  c("admin-llm", "POST", "/api/admin/llm-capabilities/probe", adminLlm.schemaReponseSondeCapacites),
  c(
    "admin-llm",
    "POST",
    "/api/admin/llm-scheduling-mode",
    adminLlm.schemaReponseModeOrdonnancement,
    adminLlm.schemaCorpsModeOrdonnancement,
  ),
  c("admin-llm", "GET", "/api/admin/llm-traffic", adminLlm.schemaReponseTraficLlm),
  c("admin-llm", "GET", "/api/admin/llm-traffic/:call_id([0-9]+)", adminLlm.schemaDetailEchangeLlm),
  c("admin-llm", "DELETE", "/api/admin/llm-traffic", adminLlm.schemaReponseEffacementTrafic),
];
