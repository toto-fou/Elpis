// SPDX-License-Identifier: MIT
/** apps/core/src/prompts/routes.ts — prompts enregistrés, partagés et templates du compte (shared_infra/chat/routes_prompts.py). */
import { getUsersLite } from "@elpis/auth";
import { HttpError, safeSlice } from "@elpis/common";
import {
  schemaCorpsIdsPrompts,
  schemaCorpsModelePrompt,
  schemaCorpsPartagePrompt,
  schemaCorpsPrompt,
} from "@elpis/contracts";
import type { Base, Ligne } from "@elpis/db";
import { intParam, parseBody, parseParams } from "@elpis/http";
import type { FastifyRequest } from "fastify";

import {
  createTemplate,
  deleteTemplate,
  ErreurGabarit,
  listTemplates,
  updateTemplate,
} from "../chat/gabarits";
import {
  clearAllSharedPrompts,
  deletePrompt,
  deleteSharedPrompt,
  getPromptById,
  listSavedPrompts,
  listSharedPrompts,
  savePrompt,
  sharePromptToUsers,
} from "../chat/prompts";
import type { Famille } from "../routes";
import { requestAccountId } from "../accounts/routes";
import type { CoreModule } from "../core-module";

interface DependancesPrompts {
  readonly base: Base;
}

function gabaritOuErreur<T>(f: () => Promise<T>): Promise<T> {
  return f().catch((e: unknown) => {
    if (e instanceof ErreurGabarit) throw new HttpError(e.status, e.message);
    throw e;
  });
}

export function creerFamillePrompts(dep: DependancesPrompts): Famille {
  const base = dep.base;
  const pathPromptId = (req: FastifyRequest): number =>
    parseParams(req, { path: { prompt_id: intParam() } }).path.prompt_id;
  const pathTemplateId = (req: FastifyRequest): number =>
    parseParams(req, { path: { template_id: intParam() } }).path.template_id;
  const route = (
    methode: "GET" | "POST" | "PUT" | "DELETE",
    chemin: string,
    traiter: Famille["routes"][number]["traiter"],
  ) => ({
    methode,
    chemin,
    processus: ["main"] as const,
    acces: "session" as const,
    traiter,
  });
  return {
    nom: "prompts",
    routes: [
      route("GET", "/api/prompts", async (req) => ({
        items: await listSavedPrompts(base, requestAccountId(req)),
      })),
      route("POST", "/api/prompts", async (req) => {
        const uid = requestAccountId(req);
        const data = parseBody(req, schemaCorpsPrompt);
        const content = data.content.trim();
        let title = (data.title ?? "").trim();
        if (!content) throw new HttpError(400, "Content required");
        if (!title) title = content.length > 30 ? `${safeSlice(content, 0, 30)}...` : content;
        return { id: await savePrompt(base, uid, title, content), ok: true };
      }),
      route("DELETE", "/api/prompts/:prompt_id", async (req) => {
        const uid = requestAccountId(req);
        if (await deletePrompt(base, uid, pathPromptId(req))) return { ok: true };
        throw new HttpError(404, "Prompt not found");
      }),
      route("GET", "/api/prompts/shared", async (req) => ({
        items: await listSharedPrompts(base, requestAccountId(req)),
      })),
      route("POST", "/api/prompts/share", async (req) => {
        const uid = requestAccountId(req);
        const { prompt_id: promptId, user_ids: asked } = parseBody(req, schemaCorpsPartagePrompt);
        const ids = [...new Set(asked)];
        if (promptId === 0 || ids.length === 0) throw new HttpError(400, "Données manquantes");
        if (ids.length > 500) throw new HttpError(400, "Trop de destinataires (max 500)");
        const moi = await base.get<{ is_admin: unknown }>("SELECT * FROM users WHERE id=?", [uid]);
        if (!(moi && Number(moi.is_admin) === 1)) {
          const permis = new Set((await getUsersLite(base, uid, true)).map((u) => Number(u.id)));
          const hors = ids.filter((t) => !permis.has(t));
          if (hors.length)
            throw new HttpError(
              403,
              `Destinataire(s) hors de votre périmètre : [${hors.slice(0, 5).join(", ")}]`,
            );
        } else {
          const existants = new Set((await getUsersLite(base, uid, false)).map((u) => Number(u.id)));
          existants.add(uid);
          const absents = ids.filter((t) => !existants.has(t));
          if (absents.length)
            throw new HttpError(404, `Destinataire(s) introuvable(s) : [${absents.slice(0, 5).join(", ")}]`);
        }
        const prompt: Ligne | null = await getPromptById(base, uid, promptId);
        if (!prompt) throw new HttpError(404, "Prompt introuvable");
        const shared = await sharePromptToUsers(base, uid, ids, prompt["title"], prompt["content"]);
        if (shared === 0) throw new HttpError(409, "The recipients' inboxes are full");
        return { ok: true, shared_count: shared };
      }),
      route("DELETE", "/api/prompts/shared/all", async (req) => {
        await clearAllSharedPrompts(base, requestAccountId(req));
        return { ok: true };
      }),
      route("DELETE", "/api/prompts/shared/:prompt_id", async (req) => {
        const uid = requestAccountId(req);
        if (await deleteSharedPrompt(base, uid, pathPromptId(req))) return { ok: true };
        throw new HttpError(404, "Prompt partagé introuvable");
      }),
      route("POST", "/api/prompts/shared/delete-batch", async (req) => {
        const uid = requestAccountId(req);
        let n = 0;
        for (const pid of parseBody(req, schemaCorpsIdsPrompts).ids ?? [])
          if (await deleteSharedPrompt(base, uid, pid)) n++;
        return { ok: true, deleted: n };
      }),
      route("GET", "/api/prompt-templates", async (req) => ({
        items: await listTemplates(base, requestAccountId(req)),
      })),
      route("POST", "/api/prompt-templates", async (req) => {
        const uid = requestAccountId(req);
        const data = parseBody(req, schemaCorpsModelePrompt);
        return { ok: true, item: await gabaritOuErreur(() => createTemplate(base, uid, data)) };
      }),
      route("PUT", "/api/prompt-templates/:template_id", async (req) => {
        const uid = requestAccountId(req);
        const id = pathTemplateId(req);
        const data = parseBody(req, schemaCorpsModelePrompt);
        const item = await gabaritOuErreur(() => updateTemplate(base, uid, id, data));
        if (item === null) throw new HttpError(404, "Template introuvable.");
        return { ok: true, item };
      }),
      route("DELETE", "/api/prompt-templates/:template_id", async (req) => {
        const uid = requestAccountId(req);
        if (!(await deleteTemplate(base, uid, pathTemplateId(req))))
          throw new HttpError(404, "Template introuvable.");
        return { ok: true };
      }),
    ],
  };
}

export const module: CoreModule = {
  name: "prompts",
  routes: (ctx) => creerFamillePrompts({ base: ctx.base }),
};
