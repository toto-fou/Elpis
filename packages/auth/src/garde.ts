// SPDX-License-Identifier: MIT
/** packages/auth/src/garde.ts — require_user_id, rôles, et gardes d'accès du socle (session, staff, admin, loopback, service, interne). */

import { HttpError, bestEffort } from "@elpis/common";
import type { CookieAttributes } from "@elpis/config";
import { estTableAbsente } from "@elpis/db";
import type { Executeur } from "@elpis/db";
import { egauxEnTempsConstant, jetonInterne } from "@elpis/security";
import type { FastifyReply, FastifyRequest } from "fastify";

import { COLONNES_IDENTITE, JOINTURE_IDENTITE, mustChangePassword, adminLevel } from "./etat-compte";
import { estLocalDirect } from "./local";
import { estRevoquee } from "./revocations";
import { sessionUserIdSchema } from "./session-schema";
import { fluxEncoreValide, validerSession } from "./session";
import type { DependancesSession, LigneUtilisateur, MetaSession, Session } from "./session";

declare module "fastify" {
  interface FastifyRequest {
    session: Session;
    sessionInitialeVide: boolean;
    utilisateur?: { id: number; username: string | null };
  }
}

/** Refus signalés au journal de sécurité : requête cross-site, rôle insuffisant, porte loopback, canal interne, jeton de service. */
export type MotifRefus = "csrf" | "role" | "loopback" | "internal" | "service";

export interface DependancesAuth {
  base: Executeur;
  config(): unknown;
  attributsCookie(): CookieAttributes;
  secret(): string;
  jetonService(): string;
  maintenant?(): number;
  /** Méthode de connexion d'une session encore admise pour ce compte (relue à chaud par le cœur). */
  sessionAdmise?(auth: unknown, ligne: LigneUtilisateur): boolean | Promise<boolean>;
  signalerRefus?(requete: FastifyRequest, motif: MotifRefus, details: Record<string, unknown>): void;
}

/** Refus transmis sans jamais faire échouer la requête autrement que par le refus lui-même. */
export function signalerRefus(
  dep: Pick<DependancesAuth, "signalerRefus">,
  requete: FastifyRequest,
  motif: MotifRefus,
  details: Record<string, unknown> = {},
): void {
  bestEffort("[auth] refusal report", () => dep.signalerRefus?.(requete, motif, details));
}

export const CHEMINS_SI_MOT_DE_PASSE_A_CHANGER = new Set([
  "/api/users/change-password",
  "/api/me-lite",
  "/api/logout-lite",
]);

export function maintenant(dep: DependancesAuth): number {
  return dep.maintenant ? dep.maintenant() : Date.now() / 1000;
}

export async function ligneUtilisateur(x: Executeur, uid: number): Promise<LigneUtilisateur | undefined> {
  return x.get<LigneUtilisateur>("SELECT * FROM users WHERE id=?", [uid]);
}

/** Compte de la session avec le fournisseur de son identité externe (`ident_*`), en une requête : sert la cohérence entre la méthode de connexion et l'état du compte. */
export async function ligneSession(x: Executeur, uid: number): Promise<LigneUtilisateur | undefined> {
  try {
    return await x.get<LigneUtilisateur>(
      `SELECT u.*, ${COLONNES_IDENTITE} FROM users u ${JOINTURE_IDENTITE} WHERE u.id=?`,
      [uid],
    );
  } catch (e) {
    if (!estTableAbsente(e)) throw e;
    return ligneUtilisateur(x, uid);
  }
}

/** Suspension et identité externe d'un compte en une requête (`ident_*` absents pour un compte local) ; `undefined` si le compte manque. */
export async function ligneAcces(
  x: Executeur,
  uid: number,
): Promise<
  | { suspended_at: unknown; ident_provider_id: unknown; ident_checked_at: unknown; ident_is_admin: unknown }
  | undefined
> {
  return x.get(`SELECT u.suspended_at, ${COLONNES_IDENTITE} FROM users u ${JOINTURE_IDENTITE} WHERE u.id=?`, [
    uid,
  ]);
}

/** Porte « méthode de connexion admise » de `dep`, absente quand il n'en fournit pas. */
function portesAdmise(dep: DependancesAuth): Pick<DependancesSession, "sessionAdmise"> {
  const admise = dep.sessionAdmise;
  return admise ? { sessionAdmise: (auth, ligne) => admise.call(dep, auth, ligne) } : {};
}

/** Portes de session branchées sur la base de `dep` (lecture du compte, révocation par `_sid`). */
export function dependancesSession(dep: DependancesAuth): DependancesSession {
  return {
    config: () => dep.config(),
    utilisateur: (uid) => ligneSession(dep.base, uid),
    revoquee: (sid) => estRevoquee(dep.base, sid),
    maintenant: () => maintenant(dep),
    ...portesAdmise(dep),
  };
}

/** Chemin comparé à la liste blanche : motif de la route, jamais un `%2F` décodé que le routeur n'a pas vu. */
function chemin(requete: FastifyRequest): string {
  const motif = (requete.routeOptions as { url?: string } | undefined)?.url;
  if (motif !== undefined) return motif;
  const brut = requete.url.split("?")[0] ?? "";
  try {
    return /%2f/iu.test(brut) ? brut : decodeURIComponent(brut);
  } catch (e) {
    if (e instanceof URIError) return brut;
    throw e;
  }
}

/** `require_user_id` : session valide ; 403 si le mot de passe doit changer. */
export async function exigerUtilisateur(requete: FastifyRequest, dep: DependancesAuth): Promise<number> {
  const brut = requete.session.get("user_id");
  if (brut === undefined || brut === null) throw new HttpError(401, "not logged in");
  const parsed = sessionUserIdSchema.safeParse(brut);
  if (!parsed.success) {
    requete.session.vider();
    throw new HttpError(401, "not logged in");
  }
  const uid = parsed.data;
  const v = await validerSession(requete.session, uid, dependancesSession(dep));
  if (!v.valide) throw new HttpError(401, "session revoked or expired");
  const ligne = v.ligne;
  requete.utilisateur = { id: uid, username: ligne?.username ?? null };
  if (mustChangePassword(ligne?.must_change_pwd) && !CHEMINS_SI_MOT_DE_PASSE_A_CHANGER.has(chemin(requete))) {
    throw new HttpError(403, "must_change_password");
  }
  return uid;
}

/** `stream_session_still_valid` sur la base : compte supprimé ou suspendu = flux coupé ; une panne des lectures rejette (l'appelant ferme le flux). */
export function revaliderFlux(
  dep: DependancesAuth,
  uid: number,
  loginTs: unknown,
  sid: unknown,
  meta: MetaSession = {},
): Promise<boolean> {
  return fluxEncoreValide(
    uid,
    loginTs,
    sid,
    {
      config: () => dep.config(),
      revoquee: (s) => estRevoquee(dep.base, s),
      maintenant: () => maintenant(dep),
      ...portesAdmise(dep),
      sessionMinTs: async (id) => {
        const r = await dep.base.get<{
          m: number | null;
          s: number | null;
          a: number | null;
          h: string | null;
          p: string | null;
        }>(
          `SELECT u.session_min_ts AS m, u.suspended_at AS s, u.is_admin AS a, u.pass_hash AS h, i.provider_id AS p FROM users u ${JOINTURE_IDENTITE} WHERE u.id = ?`,
          [id],
        );
        return r === undefined
          ? undefined
          : { min: r.m ?? null, suspended_at: r.s, is_admin: r.a, pass_hash: r.h, ident_provider_id: r.p };
      },
    },
    meta,
  );
}

/** `_require_admin` / `_require_staff` / `_require_admin_or_mod` : rôle relu en base (`is_admin` : 1 admin, 2 modérateur). */
export async function exigerRole(
  requete: FastifyRequest,
  dep: DependancesAuth,
  roles: readonly number[],
  message: string,
): Promise<number> {
  const uid = await exigerUtilisateur(requete, dep);
  const moi = await ligneUtilisateur(dep.base, uid);
  const level = moi ? adminLevel(moi.is_admin) : null;
  if (level === null || !roles.includes(level)) {
    signalerRefus(dep, requete, "role", {
      required: roles.includes(2) ? "staff" : "admin",
      role: level,
    });
    throw new HttpError(403, message);
  }
  return uid;
}

/** `Authorization: Bearer <jeton>` comparé à temps constant (`hmac.compare_digest`). */
function bearerAccepte(requete: FastifyRequest, jeton: string): boolean {
  const auth = String(requete.headers.authorization ?? "").trim();
  const recu = Buffer.from(auth.slice(7).trim());
  const attendu = Buffer.from(jeton);
  return auth.toLowerCase().startsWith("bearer ") && egauxEnTempsConstant(recu, attendu);
}

/** `require_service_token` : Bearer égal au jeton de service (503 s'il n'y en a pas, 401 sinon). */
export function exigerJetonService(
  requete: FastifyRequest,
  jeton: string,
  dep: Pick<DependancesAuth, "signalerRefus"> = {},
): void {
  if (!jeton) throw new HttpError(503, "aucun jeton de service configuré");
  if (!bearerAccepte(requete, jeton)) {
    signalerRefus(dep, requete, "service", { reason: "bad_token" });
    throw new HttpError(401, "jeton de service requis", { "WWW-Authenticate": "Bearer" });
  }
}

/** Canal main ↔ admin : boucle locale directe (403 sinon) ET Bearer égal au jeton interne (401 sinon, 503 sans secret). */
export function exigerJetonInterne(
  requete: FastifyRequest,
  jeton: string,
  dep: Pick<DependancesAuth, "signalerRefus"> = {},
): void {
  if (!estLocalDirect(requete.socket.remoteAddress, requete.headers)) {
    requete.log.warn(
      `[interne] ${requete.method} ${chemin(requete)} refusée depuis ${String(requete.socket.remoteAddress)}`,
    );
    signalerRefus(dep, requete, "internal", { reason: "not_loopback" });
    throw new HttpError(403, "Endpoint restricted to loopback");
  }
  if (!jeton) throw new HttpError(503, "aucun jeton interne configuré");
  if (!bearerAccepte(requete, jeton)) {
    signalerRefus(dep, requete, "internal", { reason: "bad_token" });
    throw new HttpError(401, "jeton interne requis", { "WWW-Authenticate": "Bearer" });
  }
}

export type GardeAuth = (requete: FastifyRequest, reponse: FastifyReply) => Promise<void>;

export function creerGardes(
  dep: DependancesAuth,
): Readonly<Record<"session" | "staff" | "admin" | "loopback" | "service" | "interne", GardeAuth>> {
  return {
    session: async (r) => {
      await exigerUtilisateur(r, dep);
    },
    staff: async (r) => {
      await exigerRole(r, dep, [1, 2], "Staff required");
    },
    admin: async (r) => {
      await exigerRole(r, dep, [1], "Admin required");
    },
    loopback: async (r) => {
      if (!estLocalDirect(r.socket.remoteAddress, r.headers)) {
        r.log.warn(`[loopback] ${r.method} ${chemin(r)} refusée depuis ${String(r.socket.remoteAddress)}`);
        signalerRefus(dep, r, "loopback");
        throw new HttpError(403, "Endpoint restricted to loopback");
      }
    },
    service: async (r) => {
      exigerJetonService(r, dep.jetonService(), dep);
    },
    interne: async (r) => {
      exigerJetonInterne(r, jetonInterne(dep.secret()), dep);
    },
  };
}
