// SPDX-License-Identifier: MIT
/** apps/core/src/chat/routes.ts — génération d'un tour de chat en flux NDJSON : ouverture commune au tour « Images » et au réveilleur des jobs (`turn/ouverture.ts`), puis le tour (chatbot_app/routes/chats.py). */
import { metaSession, revaliderFlux } from "@elpis/auth";
import type { DependancesAuth } from "@elpis/auth";
import {
  ErreurJsonPy,
  ErreurLecturePy,
  estDict,
  estErreurAnnulation,
  HttpError,
  pyJsonLoads,
  texteJsonPy,
  warnThrottled,
} from "@elpis/common";
import type { Dict } from "@elpis/common";
import type { FastifyReply, FastifyRequest } from "fastify";

import type { DefinitionRoute, Famille } from "../routes";
import { runTurn } from "../turn/execution";
import { ligneNdjson } from "../turn/ndjson";
import { imageTurn } from "../turn/image";
import { admettreTour, ouvrirTour } from "../turn/ouverture";
import type { DependancesOuverture } from "../turn/ouverture";
import { utilisateur } from "../accounts/routes";
import { ouvrirFlux } from "@elpis/http";
import type { CoreModule } from "../core-module";

export { admettreTour, ouvrirTour } from "../turn/ouverture";
export type { TourOuvert } from "../turn/ouverture";

/** Consecutive revalidation errors tolerated before the stream is closed as a lost session. */
export const ECHECS_REVALIDATION_TOLERES = 3;

export const REVALIDATION_CHAT_MS = 60_000;
const PERDUE: unique symbol = Symbol("sessionPerdue");

export interface DependancesChat extends DependancesOuverture {
  readonly auth?: DependancesAuth;
  readonly revalidationMs?: number;
  readonly arret?: AbortSignal | undefined;
}

/** Corps JSON du tour : vide = `{}` ; illisible ou pas un objet → 400 `invalid_json`. */
export function corpsDuTour(octets: Uint8Array): Dict {
  let data: unknown;
  try {
    data = octets.length ? pyJsonLoads(texteJsonPy(octets)) : {};
  } catch (e) {
    if (!(e instanceof ErreurJsonPy || e instanceof ErreurLecturePy)) throw e;
    throw new HttpError(400, "invalid_json");
  }
  if (!estDict(data)) throw new HttpError(400, "invalid_json");
  return data;
}

async function streamer(dep: DependancesChat, req: FastifyRequest, rep: FastifyReply): Promise<void> {
  const uid = utilisateur(req);
  const data = corpsDuTour(req.corpsBrut);
  if (data["image_gen"] !== null && data["image_gen"] !== undefined)
    return imageTurn(dep, rep, data, uid, await admettreTour(dep, uid, data), (surPerte) =>
      surveillerSession(dep, uid, req, surPerte),
    );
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

/** Revalide la session toutes les `revalidationMs` ; session perdue → `surPerte` une fois ; panne transitoire = flux gardé ; renvoie l'arrêt de la minuterie. */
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
  let enCours = false;
  let fini = false;
  let echecsDeSuite = 0;
  const minuterie = setInterval(() => {
    if (enCours || fini) return;
    enCours = true;
    void (async () => {
      try {
        if (await revaliderFlux(auth, uid, loginTs, sid, meta)) {
          echecsDeSuite = 0;
          return;
        }
      } catch (e) {
        echecsDeSuite++;
        warnThrottled("[chat] stream session revalidation", e);
        if (echecsDeSuite <= ECHECS_REVALIDATION_TOLERES) return;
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
