// SPDX-License-Identifier: MIT
/** apps/core/src/jobs/routes.ts — tâches de fond vues par l'utilisateur : liste (`/jobs`, `/jobs all`), arrêt, « Ne pas me réveiller » d'une conversation, signal de saisie en cours. */
import { HttpError } from "@elpis/common";
import { schemaCorpsArretJobs, schemaCorpsReveilChat } from "@elpis/contracts";
import { parseBody, parseParams, textParam } from "@elpis/http";
import type { FastifyRequest } from "fastify";

import type { ServiceJobs } from "./service";
import type { Famille } from "../routes";
import { requestAccountId } from "../accounts/routes";
import type { CoreModule } from "../core-module";
import { jobsOf } from "../core-module";

interface DependancesFamilleJobs {
  readonly service: ServiceJobs;
}

function chatDuChemin(req: FastifyRequest): string {
  return parseParams(req, { path: { chat_id: textParam({ max: 200 }) } }).path.chat_id;
}

export function creerFamilleJobs(dep: DependancesFamilleJobs): Famille {
  const s = dep.service;
  return {
    nom: "jobs",
    routes: [
      {
        methode: "GET",
        chemin: "/api/jobs",
        processus: ["main"],
        acces: "session",
        traiter: async (req) => {
          const q = parseParams(req, {
            query: {
              chat_id: textParam({ max: 200 }).default(""),
              scope: textParam({ max: 16 }).default(""),
            },
          }).query;
          if (!q.chat_id && q.scope !== "all") throw new HttpError(400, "chat_id or scope=all required");
          return s.liste(requestAccountId(req), q.scope === "all" ? null : q.chat_id);
        },
      },
      {
        methode: "POST",
        chemin: "/api/jobs/stop",
        processus: ["main"],
        acces: "session",
        traiter: async (req) => {
          const { ids, chat_id: chatId, all } = parseBody(req, schemaCorpsArretJobs);
          const tous = all === true;
          if (ids === undefined && !chatId && !tous) throw new HttpError(400, "ids, chat_id or all required");
          return s.arreterJobs(requestAccountId(req), {
            ...(ids === undefined ? {} : { ids: ids.slice(0, 200) }),
            ...(chatId && !tous ? { chatId } : {}),
            tous,
          });
        },
      },
      {
        methode: "PUT",
        chemin: "/api/saved/chats/:chat_id/wake",
        processus: ["main"],
        acces: "session",
        traiter: async (req) => {
          const chatId = chatDuChemin(req);
          const { wake_disabled: disabled } = parseBody(req, schemaCorpsReveilChat);
          if (!(await s.poserReveil(requestAccountId(req), chatId, disabled)))
            throw new HttpError(404, "chat not found");
          return { ok: true, wake_disabled: disabled };
        },
      },
      {
        methode: "POST",
        chemin: "/api/chat/:chat_id/composing",
        processus: ["main"],
        acces: "session",
        traiter: async (req) => {
          await s.saisie(requestAccountId(req), chatDuChemin(req));
          return { ok: true };
        },
      },
    ],
  };
}

export const module: CoreModule = {
  name: "jobs",
  modes: ["main"],
  routes: (ctx) => creerFamilleJobs({ service: jobsOf(ctx) }),
};
