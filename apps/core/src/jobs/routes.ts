// SPDX-License-Identifier: MIT
/** apps/core/src/jobs/routes.ts — tâches de fond vues par l'utilisateur : liste (`/jobs`, `/jobs all`), arrêt, « Ne pas me réveiller » d'une conversation, signal de saisie en cours. */
import { lireFraicheurs } from "@elpis/auth";
import { HttpError } from "@elpis/common";
import { schemaCorpsArretJobs, schemaCorpsReveilChat } from "@elpis/contracts";
import { parseBody, parseParams, textParam } from "@elpis/http";
import type { FastifyRequest } from "fastify";

import { brancherJobs } from "./branchements";
import type { ServiceJobs } from "./service";
import { routesOf } from "../routes";
import type { Famille } from "../routes";
import { requestAccountId } from "../accounts/routes";
import { JOBS } from "../core-module";
import type { CoreModule } from "../core-module";

interface DependancesFamilleJobs {
  readonly service: ServiceJobs;
}

function chatDuChemin(req: FastifyRequest): string {
  return parseParams(req, { path: { chat_id: textParam({ max: 200 }) } }).path.chat_id;
}

const mainSession = routesOf(["main"], "session");

export function creerFamilleJobs(dep: DependancesFamilleJobs): Famille {
  const s = dep.service;
  return {
    nom: "jobs",
    routes: [
      mainSession("GET", "/api/jobs", async (req) => {
        const q = parseParams(req, {
          query: {
            chat_id: textParam({ max: 200 }).default(""),
            scope: textParam({ max: 16 }).default(""),
          },
        }).query;
        if (!q.chat_id && q.scope !== "all") throw new HttpError(400, "chat_id or scope=all required");
        return s.liste(requestAccountId(req), q.scope === "all" ? null : q.chat_id);
      }),
      mainSession("POST", "/api/jobs/stop", async (req) => {
        const { ids, chat_id: chatId, all } = parseBody(req, schemaCorpsArretJobs);
        const tous = all === true;
        if (ids === undefined && !chatId && !tous) throw new HttpError(400, "ids, chat_id or all required");
        return s.arreterJobs(requestAccountId(req), {
          ...(ids === undefined ? {} : { ids: ids.slice(0, 200) }),
          ...(chatId && !tous ? { chatId } : {}),
          tous,
        });
      }),
      mainSession("PUT", "/api/saved/chats/:chat_id/wake", async (req) => {
        const chatId = chatDuChemin(req);
        const { wake_disabled: disabled } = parseBody(req, schemaCorpsReveilChat);
        if (!(await s.poserReveil(requestAccountId(req), chatId, disabled)))
          throw new HttpError(404, "chat not found");
        return { ok: true, wake_disabled: disabled };
      }),
      mainSession("POST", "/api/chat/:chat_id/composing", async (req) => {
        await s.saisie(requestAccountId(req), chatDuChemin(req));
        return { ok: true };
      }),
    ],
  };
}

export const module: CoreModule = {
  name: "jobs",
  wire: {
    bus: (ctx) => {
      const acces = {
        fraicheursFournisseurs: async () => lireFraicheurs(ctx.auth),
        localReserveAuxAdmins: ctx.isLocalLoginAdminsOnly,
      };
      ctx.provide(
        JOBS,
        brancherJobs(ctx.base, ctx.cycle, (m) => ctx.events.diffuserPartout(m), { acces }),
      );
    },
  },
  routes: (ctx) => creerFamilleJobs({ service: ctx.require(JOBS) }),
};
