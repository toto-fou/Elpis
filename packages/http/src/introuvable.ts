// SPDX-License-Identifier: MIT
/** packages/http/src/introuvable.ts — route introuvable : 404 `{"detail":"Not Found"}` (méthode ou chemin inconnu, jamais 405 ni 307), 403 pour une WebSocket. */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

import { decouperCible } from "./url";

/** Aucune route pour cette méthode et ce chemin ; WebSocket : 403. */
export function routeIntrouvable(requete: FastifyRequest, reponse: FastifyReply): FastifyReply {
  if (requete.ws) return reponse.code(403).send();
  return reponse.code(404).send({ detail: "Not Found" });
}

/** Décision prise dès `onRequest`, après CSRF, session et CORS, avant toute lecture du corps : route introuvable, ou cible hors forme origine (que Fastify route vers `/`). */
export function installerIntrouvable(app: FastifyInstance): void {
  app.addHook("onRequest", async (requete: FastifyRequest, reponse: FastifyReply) => {
    const horsOrigine = !decouperCible(requete.originalUrl).chemin.startsWith("/");
    if (requete.is404 || horsOrigine) return routeIntrouvable(requete, reponse);
    return undefined;
  });
}
