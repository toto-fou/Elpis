// SPDX-License-Identifier: MIT
/** apps/core/src/chat/routes-chats.ts — the account's conversation history and inbox. */
import { randomBytes } from "node:crypto";

import { getUsernameById } from "@elpis/auth";
import { HttpError, nowSeconds } from "@elpis/common";
import type { Dict } from "@elpis/common";
import {
  chatApprovalModeBodySchema,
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
  renameChat,
  setChatApprovalMode,
  setChatPlanMode,
  setChatTools,
  unarchiveChat,
  upsertChat,
} from "./stockage";
import { searchChats } from "./search";
import { countSharedPrompts } from "./prompts";
import { setChatProject } from "../projects/store";
import { routesOf } from "../routes";
import type { Famille } from "../routes";
import { requestAccountId } from "../accounts/routes";
import { JOBS } from "../core-module";
import type { CoreModule } from "../core-module";

/** Headers that forbid any caching. */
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

function chatIdOf(req: FastifyRequest): string {
  return parseParams(req, { path: { chat_id: textParam() } }).path.chat_id;
}

const mainSession = routesOf(["main"], "session");

export function creerFamilleChats(dep: DependancesChats): Famille {
  const base = dep.base;
  const logFor = async (uid: number, event: string, value: number): Promise<void> => {
    if (value > 0)
      dep.logMetric?.(event, value, { user: (await getUsernameById(base, uid)) || `user_${uid}` });
  };
  return {
    nom: "chats",
    routes: [
      mainSession("GET", "/api/saved/chats", async (req, rep) => {
        const uid = requestAccountId(req);
        const { archived } = parseParams(req, { query: { archived: intParam().default(0) } }).query;
        rep.header("cache-control", "no-cache");
        return { items: await listChats(base, uid, archived) };
      }),
      mainSession("GET", "/api/saved/chats/search", async (req) => {
        const uid = requestAccountId(req);
        const { q } = parseParams(req, { query: { q: textParam() } }).query;
        return { items: await searchChats(base, uid, q) };
      }),
      mainSession("POST", "/api/saved/chats/new", async (req) => {
        const uid = requestAccountId(req);
        const body = parseBody(req, schemaCorpsNouveauChat.optional()) ?? {};
        const chatId = randomBytes(12).toString("hex");
        await upsertChat(base, uid, chatId, "", [], nowSeconds());
        if (body.plan_mode === true) await setChatPlanMode(base, uid, chatId, true);
        if (body.approval_mode !== undefined)
          await setChatApprovalMode(base, uid, chatId, body.approval_mode);
        const noProject =
          !!body.project_id && (await setChatProject(base, uid, chatId, body.project_id)) === null;
        await logFor(uid, "chat_archived", await archiveChatsBeyondCap(base, uid));
        await logFor(uid, "new_chat", 1);
        return { id: chatId, ...(noProject ? { project_id: null } : {}) };
      }),
      mainSession("GET", "/api/saved/chats/:chat_id", async (req, rep) => {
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
      }),
      mainSession("PATCH", "/api/saved/chats/:chat_id", async (req) => {
        const uid = requestAccountId(req);
        const chatId = chatIdOf(req);
        const { title } = parseBody(req, schemaCorpsRenommage);
        if (!(await renameChat(base, uid, chatId, title)))
          throw new HttpError(404, "chat not found or invalid title");
        return { ok: true };
      }),
      mainSession("PUT", "/api/saved/chats/:chat_id/tools", async (req) => {
        const uid = requestAccountId(req);
        const chatId = chatIdOf(req);
        const { tools } = parseBody(req, schemaCorpsOutilsChat);
        if (!(await setChatTools(base, uid, chatId, tools))) throw new HttpError(404, "chat not found");
        return { ok: true };
      }),
      mainSession("PUT", "/api/saved/chats/:chat_id/plan-mode", async (req) => {
        const uid = requestAccountId(req);
        const chatId = chatIdOf(req);
        const { plan_mode } = parseBody(req, schemaCorpsModePlan);
        if (!(await setChatPlanMode(base, uid, chatId, plan_mode)))
          throw new HttpError(404, "chat not found");
        return { ok: true, plan_mode };
      }),
      mainSession("PUT", "/api/saved/chats/:chat_id/approval-mode", async (req) => {
        const uid = requestAccountId(req);
        const chatId = chatIdOf(req);
        const { approval_mode } = parseBody(req, chatApprovalModeBodySchema);
        if (!(await setChatApprovalMode(base, uid, chatId, approval_mode)))
          throw new HttpError(404, "chat not found");
        return { ok: true };
      }),
      mainSession("DELETE", "/api/saved/chats/:chat_id", async (req) => {
        const uid = requestAccountId(req);
        if (!(await deleteChat(base, uid, chatIdOf(req)))) throw new HttpError(404, "chat not found");
        return { ok: true };
      }),
      mainSession("POST", "/api/saved/chats/clear-all", async (req) => ({
        ok: true,
        deleted: await deleteAllChats(base, requestAccountId(req), 0),
      })),
      mainSession("POST", "/api/saved/chats/delete-batch", async (req) => {
        const uid = requestAccountId(req);
        const { ids } = parseBody(req, schemaCorpsIdsChats);
        return { ok: true, deleted: await deleteChatsByIds(base, uid, ids) };
      }),
      mainSession("POST", "/api/saved/chats/archive-batch", async (req) => {
        const uid = requestAccountId(req);
        const { ids } = parseBody(req, schemaCorpsIdsChats);
        let n = 0;
        for (const cid of ids) if (await archiveChat(base, uid, cid)) n++;
        await logFor(uid, "chat_archived", n);
        return { ok: true, archived: n };
      }),
      mainSession("POST", "/api/saved/chats/:chat_id/archive", async (req) => {
        const uid = requestAccountId(req);
        if (!(await archiveChat(base, uid, chatIdOf(req)))) throw new HttpError(404, "chat not found");
        await logFor(uid, "chat_archived", 1);
        return { ok: true };
      }),
      mainSession("POST", "/api/saved/chats/:chat_id/unarchive", async (req) => {
        const uid = requestAccountId(req);
        if (!(await unarchiveChat(base, uid, chatIdOf(req)))) throw new HttpError(404, "chat not found");
        await logFor(uid, "chat_archived", await archiveChatsBeyondCap(base, uid));
        return { ok: true };
      }),
      mainSession("GET", "/api/inbox/count", async (req) => {
        const n = await countSharedPrompts(base, requestAccountId(req));
        return { count: n, prompts: n };
      }),
    ],
  };
}

export const module: CoreModule = {
  name: "chats",
  routes: (ctx) => {
    const jobs = ctx.require(JOBS);
    return creerFamilleChats({
      base: ctx.base,
      reveilCoupe: (uid, chatId) => jobs.reveilPoseSurLeChat(uid, chatId),
    });
  },
};
