// SPDX-License-Identifier: MIT
/** apps/core/src/events/routes.ts — `/api/system-events` (main et admin) et canal interne de main (`/api/internal/events`, `/status`). */
import { exigerUtilisateur, ligneUtilisateur, metaSession, revaliderFlux } from "@elpis/auth";
import type { DependancesAuth, LigneUtilisateur } from "@elpis/auth";
import type { FastifyRequest } from "fastify";

import type { Journal } from "../journal";
import { guardRevalidation } from "./revalidation-guard";
import { routesOf } from "../routes";
import type { DefinitionRoute, Famille } from "../routes";
import { servirCanal } from "./canal";
import type { CanalInterne } from "./canal";
import type { EmpreinteDemarrage } from "./redemarrage";
import { applyAccountSuspension, applySessionRevocation } from "./revocation";
import type { CiblesRevocation } from "./revocation";
import { servirFluxSse } from "./sse";
import type { SystemEvents, VerifierSession } from "./systeme";
import { estDict, HttpError } from "@elpis/common";
import { parseParams, readJsonBody, textParam } from "@elpis/http";
import { z } from "zod";

/** Identité du flux, lue après la garde `session` : compte, staff (`is_admin` 1 ou 2), revalidation périodique. */
export interface IdentiteFlux {
  readonly uid: number;
  readonly sid?: string | null;
  readonly staff: boolean;
  readonly encoreValide?: VerifierSession;
}

export type ResoudreIdentite = (requete: FastifyRequest) => IdentiteFlux | Promise<IdentiteFlux>;

function estStaff(ligne: LigneUtilisateur | undefined): boolean {
  return ligne !== undefined && [1, 2].includes(Number(ligne.is_admin));
}

/** `api_system_events` : compte vérifié par la garde, staff relu en base ; revalidation `stream_session_still_valid`, rôle staff compris ; pannes tolérées par `guardRevalidation`. */
export function identiteDeSession(dep: DependancesAuth): ResoudreIdentite {
  return async (requete) => {
    const uid = requete.utilisateur?.id ?? (await exigerUtilisateur(requete, dep));
    const staff = estStaff(await ligneUtilisateur(dep.base, uid));
    const loginTs = requete.session.get("_login_ts");
    const sid = requete.session.get("_sid");
    const meta = metaSession(requete.session);
    const stillValid = guardRevalidation(async () => {
      if (!(await revaliderFlux(dep, uid, loginTs, sid, meta))) return false;
      return !staff || estStaff(await ligneUtilisateur(dep.base, uid));
    }, "[events]");
    return {
      uid,
      sid: typeof sid === "string" && sid !== "" ? sid : null,
      staff,
      encoreValide: stillValid,
    };
  };
}

/** Événements de contrôle appliqués par main, jamais poussés aux navigateurs (`CONTROL_TYPES`). */
export const TYPES_CONTROLE: ReadonlySet<string> = new Set([
  "session_revoked",
  "account_suspended",
  "model_cache_refresh",
]);

/** What the console may publish in main: the control events and the restart banner, nothing else. */
export const TYPES_ADMIN: ReadonlySet<string> = new Set([...TYPES_CONTROLE, "restart"]);

const TYPE_REQUIRED = "Invalid event: the type field is required.";
const INVALID_ACCOUNT_ID = "Invalid event: the uid field must be an integer.";
/** The account of a revocation or a suspension: a whole number, or null (or absent) for every account. */
const accountEventSchema = z.object({ uid: z.int().nullable().optional() });

interface ContexteMain {
  readonly canal: CanalInterne;
  readonly empreinte: EmpreinteDemarrage;
  readonly cibles: CiblesRevocation;
  readonly rafraichirModeles?: () => void;
  readonly pingCanalMs?: number;
}

interface ContexteRoutes {
  readonly systemEvents: SystemEvents;
  readonly identite: ResoudreIdentite;
  readonly arret: AbortSignal;
  readonly journal?: Journal;
  readonly surOuvertureFlux?: () => void;
  readonly pingMs?: number;
  readonly graceArretMs?: number;
  readonly main?: ContexteMain;
}

function entete(requete: FastifyRequest, nom: string): string | undefined {
  const valeur = requete.headers[nom];
  return Array.isArray(valeur) ? valeur[0] : valeur;
}

/** Crochet d'ouverture d'un flux (sonde des modèles) : un échec est journalisé, jamais propagé. */
function signalerOuverture(ctx: ContexteRoutes, chemin: string): void {
  try {
    ctx.surOuvertureFlux?.();
  } catch (e) {
    ctx.journal?.warn({ err: e }, `${chemin}: open hook failed`);
  }
}

const mainInternal = routesOf(["main"], "interne");

function routesMain(ctx: ContexteRoutes, main: ContexteMain): DefinitionRoute[] {
  return [
    mainInternal("GET", "/api/internal/events", (requete, reponse) => {
      signalerOuverture(ctx, "/api/internal/events");
      return servirCanal(reponse, main.canal, entete(requete, "last-event-id"), {
        arret: ctx.arret,
        graceMs: ctx.graceArretMs,
        pingMs: main.pingCanalMs,
        journal: ctx.journal,
      });
    }),
    mainInternal("POST", "/api/internal/events", async (requete) => {
      const corps = readJsonBody(requete);
      const message: unknown = corps.present ? corps.value : undefined;
      if (!estDict(message) || typeof message["type"] !== "string" || message["type"] === "")
        throw new HttpError(400, TYPE_REQUIRED);
      const type = message["type"];
      if (!TYPES_ADMIN.has(type)) throw new HttpError(400, `Event type refused on this channel: ${type}`);
      if (
        (type === "session_revoked" || type === "account_suspended") &&
        !accountEventSchema.safeParse(message).success
      )
        throw new HttpError(400, INVALID_ACCOUNT_ID);
      if (type === "session_revoked") await applySessionRevocation(message, main.cibles);
      else if (type === "account_suspended") await applyAccountSuspension(message, main.cibles);
      else if (type === "model_cache_refresh") main.rafraichirModeles?.();
      else ctx.systemEvents.broadcast(message, { relais: false });
      return { ok: true };
    }),
    mainInternal("GET", "/api/internal/status", () => main.empreinte.statut()),
  ];
}

const MAX_ABONNES_JOURNAL = 5;
const MAX_ABONNES_JOURNAL_PAR_COMPTE = 2;

/** Routes du bus ; celles du canal interne n'existent que dans main. */
export function familleEvenements(ctx: ContexteRoutes): Famille {
  const optionsSse = {
    pingMs: ctx.pingMs,
    journal: ctx.journal,
    arret: ctx.arret,
    graceMs: ctx.graceArretMs,
  };
  const flux: DefinitionRoute = {
    methode: "GET",
    chemin: "/api/system-events",
    processus: ["main", "admin"],
    acces: "session",
    traiter: async (requete, reponse) => {
      const identite = await ctx.identite(requete);
      signalerOuverture(ctx, "/api/system-events");
      // Journal en direct : 5 abonnés par process (refus explicite), 2 par compte (le plus ancien est remplacé).
      const { logs } = parseParams(requete, { query: { logs: textParam().optional() } }).query;
      const demande = identite.staff && logs === "1";
      if (demande) ctx.systemEvents.libererPlaceJournal(identite.uid, MAX_ABONNES_JOURNAL_PAR_COMPTE);
      if (demande && ctx.systemEvents.nombreAbonnesJournal >= MAX_ABONNES_JOURNAL) {
        await servirFluxSse(
          reponse,
          () =>
            (async function* () {
              yield '{"type": "log_unavailable"}';
            })(),
          optionsSse,
        );
        return;
      }
      await servirFluxSse(
        reponse,
        (signal) =>
          ctx.systemEvents.listen({
            isStaff: identite.staff,
            journal: demande,
            userId: identite.uid,
            sid: identite.sid ?? null,
            validityCheck: identite.encoreValide,
            signal,
          }),
        optionsSse,
      );
    },
  };
  return { nom: "evenements", routes: ctx.main ? [flux, ...routesMain(ctx, ctx.main)] : [flux] };
}
