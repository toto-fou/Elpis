// SPDX-License-Identifier: MIT
/** apps/core/src/chat/routes.ts — generation of a chat turn as an NDJSON stream: the opening shared with the waker of background jobs (`turn/ouverture.ts`), then the turn. */
import { estDict, estErreurAnnulation, HttpError, warnThrottled } from "@elpis/common";
import type { Dict } from "@elpis/common";
import type { FastifyReply, FastifyRequest } from "fastify";

import { watchSession } from "../relay/session-watch";
import type { SessionWatch } from "../relay/session-watch";
import type { DefinitionRoute, Famille } from "../routes";
import { runTurn } from "../turn/execution";
import { ligneNdjson } from "../turn/ndjson";
import { ouvrirTour } from "../turn/ouverture";
import type { DependancesOuverture } from "../turn/ouverture";
import { requestAccountId } from "../accounts/routes";
import { ouvrirFlux, readJsonBody } from "@elpis/http";
import type { CoreModule } from "../core-module";

export { admettreTour, ouvrirTour } from "../turn/ouverture";
export type { TourOuvert } from "../turn/ouverture";

const PERDUE: unique symbol = Symbol("sessionPerdue");

export interface DependancesChat extends DependancesOuverture, SessionWatch {
  readonly arret?: AbortSignal | undefined;
}

/** The turn's JSON body: empty is `{}`; unreadable is the shared 400; not an object is a 400 `invalid_json`. */
export function corpsDuTour(req: Pick<FastifyRequest, "corpsBrut">): Dict {
  const body = readJsonBody(req);
  if (!body.present) return {};
  if (!estDict(body.value)) throw new HttpError(400, "invalid_json");
  return body.value;
}

async function streamer(dep: DependancesChat, req: FastifyRequest, rep: FastifyReply): Promise<void> {
  const uid = requestAccountId(req);
  const data = corpsDuTour(req);
  const tour = await ouvrirTour(dep, uid, data);
  const sortie = ouvrirFlux(rep, { "content-type": "application/x-ndjson; charset=utf-8" }, dep.arret);
  const coupure = new AbortController();
  let perdue: () => void = () => undefined;
  const sessionPerdue = new Promise<typeof PERDUE>((ok) => (perdue = () => ok(PERDUE)));
  const arretSurveillance = watchSession(dep, uid, req, async () => {
    coupure.abort();
    perdue();
  });
  try {
    const signal = AbortSignal.any([sortie.signal, coupure.signal]);
    const evenements = runTurn({ base: dep.base }, tour.plan, tour.res, tour.base, signal)[
      Symbol.asyncIterator
    ]();
    for (;;) {
      const suivant = await Promise.race([evenements.next(), sessionPerdue]);
      if (suivant === PERDUE) {
        void evenements.return?.(undefined).catch((e: unknown) => {
          if (!estErreurAnnulation(e)) warnThrottled("[chat] turn stream close", e);
        });
        await sortie.ecrire(ligneNdjson({ type: "session_expired" }));
        break;
      }
      if (suivant.done) break;
      await sortie.ecrire(ligneNdjson(suivant.value));
    }
  } finally {
    arretSurveillance();
    sortie.fermer();
  }
}

export function creerFamilleChat(dep: DependancesChat): Famille {
  const route: DefinitionRoute = {
    methode: "POST",
    chemin: "/api/chat-saved-stream3",
    processus: ["main"],
    acces: "session",
    traiter: (req, rep) => streamer(dep, req, rep),
  };
  return { nom: "chat", routes: [route] };
}

export const module: CoreModule = {
  name: "chat",
  routes: (ctx) => creerFamilleChat({ base: ctx.base, auth: ctx.auth, arret: ctx.cycle.signalArret }),
};
