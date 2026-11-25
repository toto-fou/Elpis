// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/chats.ts — REST route contracts of the chats domain. */
import * as chats from "../chats";
import * as rag from "../rag";
import { schemaOk } from "../commun";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("chats", "GET", "/api/saved/chats", chats.schemaListeChats),
  c("chats", "GET", "/api/saved/chats/search", chats.schemaListeChats),
  c("chats", "POST", "/api/saved/chats/new", chats.schemaReponseNouveauChat, chats.schemaCorpsNouveauChat),
  c("chats", "GET", "/api/saved/chats/:chat_id", chats.schemaChat),
  c("chats", "PATCH", "/api/saved/chats/:chat_id", schemaOk, chats.schemaCorpsRenommage),
  c("chats", "PUT", "/api/saved/chats/:chat_id/tools", schemaOk, chats.schemaCorpsOutilsChat),
  c(
    "chats",
    "PUT",
    "/api/saved/chats/:chat_id/plan-mode",
    chats.schemaReponseModePlan,
    chats.schemaCorpsModePlan,
  ),
  c("chats", "PUT", "/api/saved/chats/:chat_id/rag", rag.schemaReponseRagChat, rag.schemaCorpsRagChat),
  c(
    "chats",
    "PUT",
    "/api/saved/chats/:chat_id/save-messages",
    chats.schemaReponseSauvegardeMessages,
    chats.schemaCorpsSauvegardeMessages,
  ),
  c("chats", "DELETE", "/api/saved/chats/:chat_id", schemaOk),
  c("chats", "POST", "/api/saved/chats/clear-all", chats.schemaReponseSuppressions),
  c(
    "chats",
    "POST",
    "/api/saved/chats/delete-batch",
    chats.schemaReponseSuppressions,
    chats.schemaCorpsIdsChats,
  ),
  c(
    "chats",
    "POST",
    "/api/saved/chats/archive-batch",
    chats.schemaReponseArchivages,
    chats.schemaCorpsIdsChats,
  ),
  c("chats", "POST", "/api/saved/chats/:chat_id/archive", schemaOk),
  c("chats", "POST", "/api/saved/chats/:chat_id/unarchive", schemaOk),
  c("chats", "GET", "/api/inbox/count", chats.schemaReponseBoiteReception),
];
