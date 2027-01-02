// SPDX-License-Identifier: MIT
/** apps/core/src/relay/index.ts — family of the relay to the tool host: HTTP and WebSocket routes of the relayed prefixes, terminal registry, shutdown. */
import { compteSuspendu, dependancesParDefaut, estInterSite, metaSession, revaliderFlux } from "@elpis/auth";
import type { MetaSession } from "@elpis/auth";
import type { DependancesAuth } from "@elpis/auth";
import { HttpError, percentDecode } from "@elpis/common";
import { configFile } from "@elpis/config";
import type { FastifyInstance, FastifyRequest, HTTPMethods } from "fastify";
import { Agent } from "undici";
import type { WebSocket } from "ws";

import { base } from "../base";
import { memoKey } from "../core-module";
import type { CoreModule } from "../core-module";
import { journal as journalDomaine } from "../journal";
import type { Journal } from "../journal";
import type { Acces, DefinitionRoute, Famille, Traitement, TraitementWs } from "../routes";
import { isPreviewPath, isRelayedPath, PREVIEW_PREFIXES, RELAY_PREFIXES, urlAmont, wsUrl } from "./chemins";
import { familleJetonApercu, previewPathIssuedAt, previewPathUid } from "./apercu";
import { sandboxHostFor } from "./hotes";
import { refuser, relayerHttp } from "./http";
import type { ContexteHttp, Revalidation } from "./http";
import { entetesRelais } from "./identite";
import { guardRevalidation } from "../events";
import { ConnexionWs, fermee, fermerBorne } from "./ws";
import type { PreparationWs } from "./ws";
import { cheminDecode, decouperCible } from "@elpis/http";

export const AUCUN_HOTE = "No tool host declared: mcp.json › sandboxHosts";
const SANS_JETON = "Tool host without a service token.";
const APERCU_EXPIRE = "Preview expired: reload it";
const METHODES_SANS_WS: HTTPMethods[] = ["HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];
export const SESSION_RECHECK_MS = 60_000;

export interface OptionsRelais {
  readonly journal?: Journal;
  /** `cycle.signalArret`: relayed WebSockets closed with 1012 and SSE streams ended as soon as the stop is announced. */
  readonly arret?: AbortSignal;
  readonly delaiConnexionMs?: number;
  readonly battementMs?: number;
  /** Past this delay, a close without an answer cuts the transport (5 s). */
  readonly delaiFermetureMs?: number;
  /** Dependencies of session revalidation (`revaliderFlux`); default: the production ones on the core's database. */
  readonly auth?: DependancesAuth;
  readonly revalidationMs?: number;
}

export interface Relais {
  readonly famille: Famille;
  /** Revocation (event bus): relayed WebSockets of the account (with `sid`, of this session only) closed as on expiry (4001 on both sides, the host kills the PTYs); `null` = all (returns -1). */
  fermerTerminauxDuCompte(uid: number | null, sid?: string): number;
  openTerminals(): number;
  fermer(): Promise<void>;
}

function estRouteApercu(requete: FastifyRequest): boolean {
  const motif = requete.routeOptions.url ?? "";
  return PREVIEW_PREFIXES.some((p) => motif.startsWith(p));
}

/** Identity of the preview path (decoded), or that of the session set by the guard. */
function uidDeLaRequete(requete: FastifyRequest): {
  uid: number | null;
  apercu: boolean;
  emisLe: number | null;
} {
  if (!estRouteApercu(requete)) return { uid: requete.utilisateur?.id ?? null, apercu: false, emisLe: null };
  const decode = cheminDecode(requete);
  const uid = isPreviewPath(decode) ? previewPathUid(decode) : null;
  return { uid, apercu: true, emisLe: uid === null ? null : previewPathIssuedAt(decode) };
}

export function creerRelais(options: OptionsRelais = {}): Relais {
  const journal = options.journal ?? journalDomaine("sandbox-relay");
  const delaiConnexionMs = options.delaiConnexionMs ?? 5_000;
  const battementMs = options.battementMs ?? 20_000;
  const delaiFermetureMs = options.delaiFermetureMs ?? 5_000;
  const agent = new Agent({
    connect: { timeout: delaiConnexionMs },
    headersTimeout: 0,
    bodyTimeout: 0,
    keepAliveTimeout: 5_000,
  });
  const revalidationMs = options.revalidationMs ?? SESSION_RECHECK_MS;
  const ctx: ContexteHttp = { agent, journal, flux: new Set(), arret: options.arret, revalidationMs };
  let authParDefaut: DependancesAuth | undefined;
  const terminaux = new Map<number, Set<ConnexionWs>>();
  const preparations = new WeakMap<FastifyRequest, PreparationWs>();
  const enGarde = new WeakSet<FastifyRequest>();

  /** Closings in progress (bounded), awaited by the relay's shutdown. */
  const enFermeture = new Set<Promise<void>>();
  const suivre = (fin: Promise<void>): void => {
    enFermeture.add(fin);
    void fin.then(() => enFermeture.delete(fin));
  };
  const retirer = (c: ConnexionWs): void => {
    const ouvertes = terminaux.get(c.uid);
    ouvertes?.delete(c);
    if (ouvertes?.size === 0) terminaux.delete(c.uid);
    suivre(c.fin);
  };

  /** Account of a preview token: present, not suspended, and token issued after the account's session floor (the token only checks its signature). */
  async function apercuAutorise(uid: number, emisLe: number | null): Promise<boolean> {
    const ligne = await base().get<{ suspended_at: unknown; session_min_ts: unknown }>(
      "SELECT suspended_at, session_min_ts FROM users WHERE id=?",
      [uid],
    );
    if (ligne === undefined || compteSuspendu(ligne)) return false;
    const plancher = Math.max(Number(ligne.session_min_ts ?? 0), configFile().security.session.global_min_ts);
    return emisLe !== null && !(plancher > 0 && emisLe + 1 < plancher);
  }

  /** Is the browser session still valid? An error goes up to the stream guard. */
  function sessionValide(uid: number, loginTs: unknown, sid: unknown, meta: MetaSession): Promise<boolean> {
    return revaliderFlux(
      options.auth ?? (authParDefaut ??= dependancesParDefaut(base())),
      uid,
      loginTs,
      sid,
      meta,
    );
  }

  function sidDeSession(requete: FastifyRequest): string | undefined {
    const sid = requete.session.get("_sid");
    return typeof sid === "string" && sid !== "" ? sid : undefined;
  }

  /** Revalidation of the session read at opening. */
  function revalidation(requete: FastifyRequest, uid: number): Revalidation {
    const loginTs = requete.session.get("_login_ts");
    const sid = requete.session.get("_sid");
    const meta = metaSession(requete.session);
    return guardRevalidation(() => sessionValide(uid, loginTs, sid, meta));
  }

  /** Order: identity, host of the account (`by_user` assignment recorded on the way), token, then relay. */
  const traiter: Traitement = async (requete, reponse) => {
    if (!isRelayedPath(cheminDecode(requete))) throw new HttpError(404);
    const { uid, apercu, emisLe } = uidDeLaRequete(requete);
    if (uid === null) return refuser(reponse, apercu ? 403 : 401, apercu ? APERCU_EXPIRE : "not logged in");
    if (apercu && !(await apercuAutorise(uid, emisLe))) return refuser(reponse, 403, APERCU_EXPIRE);
    const hote = await sandboxHostFor(uid);
    if (hote === null) return refuser(reponse, 503, AUCUN_HOTE);
    if (!hote.token) return refuser(reponse, 503, SANS_JETON);
    return relayerHttp(
      requete,
      reponse,
      hote,
      uid,
      ctx,
      apercu,
      apercu ? undefined : revalidation(requete, uid),
    );
  };

  /** Checks before the upgrade; any refusal becomes a 403 at the handshake. */
  async function preparerWs(requete: FastifyRequest): Promise<PreparationWs | null> {
    const { uid, apercu } = uidDeLaRequete(requete);
    if (uid === null || apercu || !isRelayedPath(cheminDecode(requete))) return null;
    const hote = await sandboxHostFor(uid);
    if (hote === null || !hote.token || estInterSite(requete.headers, requete.host)) return null;
    const { chemin, requete: query } = decouperCible(requete.originalUrl);
    const url = urlAmont(wsUrl(hote.url), chemin, query);
    if (url === null) return null;
    return {
      uid,
      url,
      entetes: await entetesRelais(hote, uid),
      chemin: percentDecode(chemin),
      sid: sidDeSession(requete),
      revalider: revalidation(requete, uid),
    };
  }

  const relayerWs: TraitementWs = (socket: WebSocket, requete) => {
    const preparation = preparations.get(requete);
    preparations.delete(requete);
    if (preparation === undefined || options.arret?.aborted) {
      fermerBorne(socket, preparation === undefined ? 1011 : 1012, "", delaiFermetureMs);
      suivre(fermee(socket));
      return;
    }
    const connexion = new ConnexionWs(socket, preparation, {
      journal,
      delaiConnexionMs,
      battementMs,
      revalidationMs,
      delaiFermetureMs,
      surFin: retirer,
    });
    const ouvertes = terminaux.get(preparation.uid) ?? new Set<ConnexionWs>();
    ouvertes.add(connexion);
    terminaux.set(preparation.uid, ouvertes);
    connexion.demarrer();
  };

  function toutes(): ConnexionWs[] {
    return [...terminaux.values()].flatMap((s) => [...s]);
  }

  function arreter(): void {
    for (const finir of [...ctx.flux]) finir();
    for (const c of toutes()) c.fermer(1012);
  }
  options.arret?.addEventListener("abort", arreter, { once: true });

  /** Body never read nor validated (the host applies its limits), routes outside the app CORS, refusals in the relay format. */
  async function contexte(sous: FastifyInstance): Promise<void> {
    sous.removeAllContentTypeParsers();
    sous.addContentTypeParser("*", (_requete, _flux, fini) => {
      fini(null);
    });
    sous.addHook("onRoute", (route) => {
      route.config = Object.assign({}, route.config, { horsCors: true });
    });
    sous.addHook("preParsing", async (requete, _reponse, charge) => {
      delete requete.raw.headers["content-type"];
      return charge;
    });
    sous.addHook("onRequest", async (requete) => {
      enGarde.add(requete);
    });
    sous.addHook("preHandler", async (requete, reponse) => {
      enGarde.delete(requete);
      if (!requete.ws) return undefined;
      const preparation = await preparerWs(requete);
      if (preparation === null) return reponse.code(403).send();
      preparations.set(requete, preparation);
      return undefined;
    });
    sous.setErrorHandler((erreur, requete, reponse) => {
      if (requete.ws) return reponse.code(403).send();
      if (enGarde.has(requete) && erreur instanceof HttpError && [401, 403].includes(erreur.statusCode)) {
        return refuser(reponse, 401, "not logged in");
      }
      throw erreur;
    });
    sous.addHook("onClose", async () => {
      await relais.fermer();
    });
  }

  function routes(prefixe: string, acces: Acces): DefinitionRoute[] {
    const chemin = `${prefixe}*`;
    return [
      { methode: "GET", chemin, processus: ["main"], acces, traiter, ws: relayerWs },
      { methode: METHODES_SANS_WS, chemin, processus: ["main"], acces, traiter },
    ];
  }

  const relais: Relais = {
    famille: {
      nom: "relais",
      contexte,
      routes: [
        ...RELAY_PREFIXES.flatMap((p) => routes(p, "session")),
        // Files only: read, never written nor kept open.
        ...PREVIEW_PREFIXES.map((p): DefinitionRoute => ({
          methode: ["GET", "HEAD"],
          chemin: `${p}*`,
          processus: ["main"],
          acces: "public",
          traiter,
        })),
      ],
    },
    fermerTerminauxDuCompte(uid, sid) {
      const du = uid === null ? toutes() : [...(terminaux.get(uid) ?? [])];
      const cibles = sid === undefined ? du : du.filter((c) => c.preparation.sid === sid);
      for (const c of cibles) c.expirer();
      return uid === null ? -1 : cibles.length;
    },
    openTerminals: () => toutes().length,
    async fermer() {
      arreter();
      await Promise.all([agent.destroy(), ...enFermeture]);
    },
  };
  return relais;
}

export { familleJetonApercu } from "./apercu";
export { PREVIEW_PREFIXES, RELAY_PREFIXES } from "./chemins";
export { sandboxHostFor } from "./hotes";
export { entetesRelais, identiteRelais } from "./identite";

export const RELAY = memoKey<Relais>("relay");

/** Relay to the tool host, closed with the process; a revoked account loses its terminals. */
export const module: CoreModule = {
  name: "relay",
  wire: {
    relay: (ctx) => {
      const relay = creerRelais({
        journal: ctx.journal.child({ domaine: "sandbox-relay" }),
        arret: ctx.cycle.signalArret,
        auth: ctx.auth,
      });
      ctx.provide(RELAY, relay);
      ctx.cycle.alArret("relay to the tool host", () => relay.fermer());
    },
  },
  busHooks: (ctx) => ({
    closeTerminals: (uid, sid) => ctx.require(RELAY).fermerTerminauxDuCompte(uid, sid),
  }),
  routes: (ctx) => [ctx.require(RELAY).famille, familleJetonApercu],
};
