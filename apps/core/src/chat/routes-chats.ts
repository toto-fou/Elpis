// SPDX-License-Identifier: MIT
/** apps/core/src/chat/routes-chats.ts — historique des conversations du compte (chatbot_app/routes/saved_chats.py) et boîte de réception. */
import { randomBytes } from "node:crypto";

import { getUsernameById } from "@elpis/auth";
import { HttpError } from "@elpis/common";
import type { Dict } from "@elpis/common";
import {
  schemaCorpsIdsChats,
  schemaCorpsModePlan,
  schemaCorpsNouveauChat,
  schemaCorpsOutilsChat,
  schemaCorpsRenommage,
} from "@elpis/contracts";
import type { Base } from "@elpis/db";
import { intParam, parseBody, parseParams, textParam } from "@elpis/http";
import type { FastifyRequest } from "fastify";

import {
  archiveChat,
  archiveChatsBeyondCap,
  deleteAllChats,
  deleteChat,
  deleteChatsByIds,
  getChat,
  listChats,
  maintenant,
  renameChat,
  searchChats,
  setChatPlanMode,
  setChatTools,
  unarchiveChat,
  upsertChat,
} from "./stockage";
import type { ChatSummaryRow } from "./rows-schema";
import { countSharedPrompts } from "./prompts";
import { setChatProject } from "../projects/store";
import type { Famille } from "../routes";
import { requestAccountId } from "../accounts/routes";
import type { CoreModule } from "../core-module";

/** `_no_cache` (routes/_helpers.py). */
const SANS_CACHE_STRICT = {
  "cache-control": "no-cache, no-store, must-revalidate",
  pragma: "no-cache",
  expires: "0",
};

interface DependancesChats {
  readonly base: Base;
  readonly logMetric?: (nom: string, valeur: number, etiquettes: Record<string, unknown>) => void;
  /** "Do not wake me" set on the conversation (background tasks); `null`: not set, the field is not rendered. */
  readonly reveilCoupe?: (uid: number, chatId: string) => Promise<boolean | null>;
}

/** A list row as the interface reads it. */
function spelledSummary(r: ChatSummaryRow): Dict {
  return {
    id: r.id,
    title: r.title,
    updated_at: r.updated_at,
    archived: r.archived,
    project_id: r.project_id,
  };
}

function chatIdOf(req: FastifyRequest): string {
  return parseParams(req, { path: { chat_id: textParam() } }).path.chat_id;
}

export function creerFamilleChats(dep: DependancesChats): Famille {
  const base = dep.base;
  return {
    nom: "chats",
    routes: [
      {
        methode: "GET",
        chemin: "/api/saved/chats",
        processus: ["main"],
        acces: "session",
        traiter: async (req, rep) => {
          const uid = requestAccountId(req);
          const { archived } = parseParams(req, { query: { archived: intParam().default(0) } }).query;
          rep.header("cache-control", "no-cache");
          return { items: (await listChats(base, uid, archived)).map(spelledSummary) };
        },
      },
      {
        methode: "GET",
        chemin: "/api/saved/chats/search",
        processus: ["main"],
        acces: "session",
        traiter: async (req) => {
          const uid = requestAccountId(req);
          const { q, archived, deep } = parseParams(req, {
            query: { q: textParam(), archived: intParam().default(0), deep: intParam().default(0) },
          }).query;
          if (!q) return { items: [] };
          return { items: (await searchChats(base, uid, q, archived, deep !== 0)).map(spelledSummary) };
        },
      },
      {
        methode: "POST",
        chemin: "/api/saved/chats/new",
        processus: ["main"],
        acces: "session",
        traiter: async (req) => {
          const uid = requestAccountId(req);
          const body = parseBody(req, schemaCorpsNouveauChat.optional()) ?? {};
          const chatId = randomBytes(12).toString("hex");
          await upsertChat(base, uid, chatId, "", [], maintenant());
          if (body.plan_mode === true) await setChatPlanMode(base, uid, chatId, true);
          const noProject =
            !!body.project_id && (await setChatProject(base, uid, chatId, body.project_id)) === null;
          await archiveChatsBeyondCap(base, uid);
          const nom = (await getUsernameById(base, uid)) || `user_${uid}`;
          dep.logMetric?.("new_chat", 1, { user: nom });
          return { id: chatId, ...(noProject ? { project_id: null } : {}) };
        },
      },
      {
        methode: "GET",
        chemin: "/api/saved/chats/:chat_id",
        processus: ["main"],
        acces: "session",
        traiter: async (req, rep) => {
          const uid = requestAccountId(req);
          const c = await getChat(base, uid, chatIdOf(req));
          if (!c) throw new HttpError(404, "chat not found");
          const answer: Dict = { ...c };
          delete answer["memory_snapshot"];
          delete answer["head_date"];
          const coupe = dep.reveilCoupe ? await dep.reveilCoupe(uid, c.id) : null;
          if (coupe !== null) answer["wake_disabled"] = coupe;
          rep.headers(SANS_CACHE_STRICT);
          return answer;
        },
      },
      {
        methode: "PATCH",
        chemin: "/api/saved/chats/:chat_id",
        processus: ["main"],
        acces: "session",
        traiter: async (req) => {
          const uid = requestAccountId(req);
          const chatId = chatIdOf(req);
          const { title } = parseBody(req, schemaCorpsRenommage);
          if (!(await renameChat(base, uid, chatId, title)))
            throw new HttpError(404, "chat not found or invalid title");
          return { ok: true };
        },
      },
      {
        methode: "PUT",
        chemin: "/api/saved/chats/:chat_id/tools",
        processus: ["main"],
        acces: "session",
        traiter: async (req) => {
          const uid = requestAccountId(req);
          const chatId = chatIdOf(req);
          const { tools } = parseBody(req, schemaCorpsOutilsChat);
          if (!(await setChatTools(base, uid, chatId, tools))) throw new HttpError(404, "chat not found");
          return { ok: true };
        },
      },
      {
        methode: "PUT",
        chemin: "/api/saved/chats/:chat_id/plan-mode",
        processus: ["main"],
        acces: "session",
        traiter: async (req) => {
          const uid = requestAccountId(req);
          const chatId = chatIdOf(req);
          const { plan_mode } = parseBody(req, schemaCorpsModePlan);
          if (!(await setChatPlanMode(base, uid, chatId, plan_mode)))
            throw new HttpError(404, "chat not found");
          return { ok: true, plan_mode };
        },
      },
      {
        methode: "DELETE",
        chemin: "/api/saved/chats/:chat_id",
        processus: ["main"],
        acces: "session",
        traiter: async (req) => {
          const uid = requestAccountId(req);
          if (!(await deleteChat(base, uid, chatIdOf(req)))) throw new HttpError(404, "chat not found");
          return { ok: true };
        },
      },
      {
        methode: "POST",
        chemin: "/api/saved/chats/clear-all",
        processus: ["main"],
        acces: "session",
        traiter: async (req) => ({ ok: true, deleted: await deleteAllChats(base, requestAccountId(req), 0) }),
      },
      {
        methode: "POST",
        chemin: "/api/saved/chats/delete-batch",
        processus: ["main"],
        acces: "session",
        traiter: async (req) => {
          const uid = requestAccountId(req);
          const { ids } = parseBody(req, schemaCorpsIdsChats);
          return { ok: true, deleted: await deleteChatsByIds(base, uid, ids) };
        },
      },
      {
        methode: "POST",
        chemin: "/api/saved/chats/archive-batch",
        processus: ["main"],
        acces: "session",
        traiter: async (req) => {
          const uid = requestAccountId(req);
          const { ids } = parseBody(req, schemaCorpsIdsChats);
          let n = 0;
          for (const cid of ids) if (await archiveChat(base, uid, cid)) n++;
          return { ok: true, archived: n };
        },
      },
      {
        methode: "POST",
        chemin: "/api/saved/chats/:chat_id/archive",
        processus: ["main"],
        acces: "session",
        traiter: async (req) => {
          const uid = requestAccountId(req);
          if (!(await archiveChat(base, uid, chatIdOf(req)))) throw new HttpError(404, "chat not found");
          return { ok: true };
        },
      },
      {
        methode: "POST",
        chemin: "/api/saved/chats/:chat_id/unarchive",
        processus: ["main"],
        acces: "session",
        traiter: async (req) => {
          const uid = requestAccountId(req);
          if (!(await unarchiveChat(base, uid, chatIdOf(req)))) throw new HttpError(404, "chat not found");
          await archiveChatsBeyondCap(base, uid);
          return { ok: true };
        },
      },
      {
        methode: "GET",
        chemin: "/api/inbox/count",
        processus: ["main"],
        acces: "session",
        traiter: async (req) => {
          const n = await countSharedPrompts(base, requestAccountId(req));
          return { count: n, prompts: n };
        },
      },
    ],
  };
}

export const module: CoreModule = {
  name: "chats",
  routes: (ctx) => {
    const jobs = ctx.jobs;
    return creerFamilleChats({
      base: ctx.base,
      ...(jobs
        ? { reveilCoupe: (uid: number, chatId: string) => jobs.reveilPoseSurLeChat(uid, chatId) }
        : {}),
    });
  },
};
