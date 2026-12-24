// SPDX-License-Identifier: MIT
/** apps/core/src/notifications/routes.ts — centre de notifications du compte : liste, compteur, lu/non lu, suppression (shared_infra/notifications/routes.py). */
import type { Base } from "@elpis/db";
import type { FastifyRequest } from "fastify";

import {
  clearAll,
  countUnread,
  deleteNotification,
  listNotifications,
  markAllRead,
  markRead,
  markUnread,
} from "./stockage";
import type { DefinitionRoute, Famille, Traitement } from "../routes";
import { requestAccountId } from "../accounts/routes";
import { intParam, parseParams } from "@elpis/http";
import type { CoreModule } from "../core-module";
import { installerPublicationNotifications } from "./envoi";

interface DependancesNotifications {
  readonly base: Base;
}

function route(methode: DefinitionRoute["methode"], chemin: string, traiter: Traitement): DefinitionRoute {
  return { methode, chemin, processus: ["main"], acces: "session", traiter };
}

const idNotification = (req: FastifyRequest): number =>
  parseParams(req, { path: { notif_id: intParam() } }).path.notif_id;

/** Chaque requête est filtrée par le compte : l'id d'une notification d'autrui ne change rien. */
export function creerFamilleNotifications(dep: DependancesNotifications): Famille {
  const base = dep.base;
  return {
    nom: "notifications",
    routes: [
      route("GET", "/api/notifications", async (req) => {
        const uid = requestAccountId(req);
        const { query } = parseParams(req, {
          query: { before: intParam().optional(), limit: intParam().default(50) },
        });
        const limite = Math.max(1, Math.min(query.limit, 100));
        const items = await listNotifications(base, uid, limite, query.before ?? null);
        return { items, unread: await countUnread(base, uid) };
      }),
      route("GET", "/api/notifications/unread-count", async (req) => ({
        count: await countUnread(base, requestAccountId(req)),
      })),
      route("PATCH", "/api/notifications/:notif_id/read", async (req) => {
        const uid = requestAccountId(req);
        await markRead(base, uid, idNotification(req));
        return { ok: true, unread: await countUnread(base, uid) };
      }),
      route("PATCH", "/api/notifications/:notif_id/unread", async (req) => {
        const uid = requestAccountId(req);
        await markUnread(base, uid, idNotification(req));
        return { ok: true, unread: await countUnread(base, uid) };
      }),
      route("POST", "/api/notifications/read-all", async (req) => ({
        ok: true,
        marked: await markAllRead(base, requestAccountId(req)),
        unread: 0,
      })),
      route("DELETE", "/api/notifications/:notif_id", async (req) => {
        const uid = requestAccountId(req);
        await deleteNotification(base, uid, idNotification(req));
        return { ok: true, unread: await countUnread(base, uid) };
      }),
      route("POST", "/api/notifications/clear", async (req) => ({
        ok: true,
        cleared: await clearAll(base, requestAccountId(req)),
        unread: 0,
      })),
    ],
  };
}

export const module: CoreModule = {
  name: "notifications",
  wire: {
    bus: (ctx) =>
      installerPublicationNotifications(async (message) => void (await ctx.events.diffuserPartout(message))),
  },
  routes: (ctx) => creerFamilleNotifications({ base: ctx.base }),
};
