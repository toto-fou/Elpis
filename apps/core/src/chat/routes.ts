// SPDX-License-Identifier: MIT
/** apps/core/src/chat/routes.ts — generation of a chat turn as an NDJSON stream: the opening shared with the waker of background jobs (`turn/ouverture.ts`), then the turn. */
import { metaSession, revaliderFlux } from "@elpis/auth";
import type { DependancesAuth } from "@elpis/auth";
import { estDict, estErreurAnnulation, HttpError, warnThrottled } from "@elpis/common";
import type { Dict } from "@elpis/common";
import type { FastifyReply, FastifyRequest } from "fastify";

import { guardRevalidation } from "../relay/revalidation-guard";
import type { DefinitionRoute, Famille } from "../routes";
import { runTurn } from "../turn/execution";
import { ligneNdjson } from "../turn/ndjson";
import { ouvrirTour } from "../turn/ouverture";
import type { DependancesOuverture } from "../turn/ouverture";
import { utilisateur } from "../accounts/routes";
import { ouvrirFlux, readJsonBody } from "@elpis/http";
import type { CoreModule } from "../core-module";

export { admettreTour, ouvrirTour } from "../turn/ouverture";
export type { TourOuvert } from "../turn/ouverture";

export const REVALIDATION_CHAT_MS = 60_000;
const PERDUE: unique symbol = Symbol("sessionPerdue");

export interface DependancesChat extends DependancesOuverture {
  readonly auth?: DependancesAuth;
  readonly revalidationMs?: number;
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
  const uid = utilisateur(req);
  const data = corpsDuTour(req);
  const tour = await ouvrirTour(dep, uid, data);
  const sortie = ouvrirFlux(rep, { "content-type": "application/x-ndjson; charset=utf-8" }, dep.arret);
  const coupure = new AbortController();
  let perdue: () => void = () => undefined;
  const sessionPerdue = new Promise<typeof PERDUE>((ok) => (perdue = () => ok(PERDUE)));
  const arretSurveillance = surveillerSession(dep, uid, req, async () => {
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

/** Checks the session again every `revalidationMs`; session lost → `surPerte` once; a passing failure is tolerated by `guardRevalidation`; returns what stops the timer. */
export function surveillerSession(
  dep: DependancesChat,
  uid: number,
  req: FastifyRequest,
  surPerte: () => Promise<void>,
): () => void {
  const auth = dep.auth;
  if (!auth) return () => undefined;
  const loginTs = req.session.get("_login_ts");
  const sid = req.session.get("_sid");
  const meta = metaSession(req.session);
  const stillValid = guardRevalidation(() => revaliderFlux(auth, uid, loginTs, sid, meta), "[chat]");
  let enCours = false;
  let fini = false;
  const minuterie = setInterval(() => {
    if (enCours || fini) return;
    enCours = true;
    void (async () => {
      try {
        if (await stillValid()) return;
      } finally {
        enCours = false;
      }
      fini = true;
      clearInterval(minuterie);
      await surPerte().catch((e: unknown) => {
        if (!estErreurAnnulation(e)) warnThrottled("[chat] session loss handler", e);
      });
    })();
  }, dep.revalidationMs ?? REVALIDATION_CHAT_MS);
  minuterie.unref();
  return () => {
    fini = true;
    clearInterval(minuterie);
  };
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
