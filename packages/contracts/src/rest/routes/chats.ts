// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/chats.ts — REST route contracts of the chats domain. */
import * as chats from "../chats";
import { schemaOk } from "../commun";
import { contracts } from "../contrat";

export const routes = contracts("chats", {
  "GET /api/saved/chats": chats.schemaListeChats,
  "GET /api/saved/chats/search": chats.schemaListeChats,
  "POST /api/saved/chats/new": [chats.schemaReponseNouveauChat, chats.schemaCorpsNouveauChat],
  "GET /api/saved/chats/:chat_id": chats.schemaChat,
  "PATCH /api/saved/chats/:chat_id": [schemaOk, chats.schemaCorpsRenommage],
  "PUT /api/saved/chats/:chat_id/tools": [schemaOk, chats.schemaCorpsOutilsChat],
  "PUT /api/saved/chats/:chat_id/plan-mode": [chats.schemaReponseModePlan, chats.schemaCorpsModePlan],
  "PUT /api/saved/chats/:chat_id/save-messages": [
    chats.schemaReponseSauvegardeMessages,
    chats.schemaCorpsSauvegardeMessages,
  ],
  "DELETE /api/saved/chats/:chat_id": schemaOk,
  "POST /api/saved/chats/clear-all": chats.schemaReponseSuppressions,
  "POST /api/saved/chats/delete-batch": [chats.schemaReponseSuppressions, chats.schemaCorpsIdsChats],
  "POST /api/saved/chats/archive-batch": [chats.schemaReponseArchivages, chats.schemaCorpsIdsChats],
  "POST /api/saved/chats/:chat_id/archive": schemaOk,
  "POST /api/saved/chats/:chat_id/unarchive": schemaOk,
  "GET /api/inbox/count": chats.schemaReponseBoiteReception,
});
