// SPDX-License-Identifier: MIT
/** packages/auth/src/session.ts — session de requête (lue / modifiée comme `Session` de Starlette) et portes de validité de deps.py. */
import { estErreurAnnulation, warnThrottled, journalDe } from "@elpis/common";
import { configFileOf } from "@elpis/config";
import { estTableAbsente } from "@elpis/db";

import { compteSuspendu } from "./etat-compte";
import { DUREE_MAX_SESSION_S } from "./revocations";
import { sessionFloorSchema, sessionStateSchema } from "./session-schema";
import type { SessionState } from "./session-schema";

const CLES_RESERVEES: ReadonlySet<string> = new Set([
  "uid",
  "user",
  "user_id",
  "_sid",
  "_auth",
  "_login_ts",
  "_exp",
]);
const CLES_PROTOTYPE: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

/** Copie sans prototype des données, clés de prototype écartées. */
function sansPrototype(donnees: Record<string, unknown>): Record<string, unknown> {
  const copie: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const [cle, valeur] of Object.entries(donnees)) if (!CLES_PROTOTYPE.has(cle)) copie[cle] = valeur;
  return copie;
}

/** Porte d'écriture de l'identité : exportée ici, absente de l'index du paquet, réservée à ouverture.ts. */
export const ECRIRE_IDENTITE: unique symbol = Symbol("ecrireIdentite");

export class Session {
  #donnees: Record<string, unknown>;
  lue = false;
  modifiee = false;

  constructor(donnees: Record<string, unknown> = {}) {
    this.#donnees = sansPrototype(donnees);
  }

  get(cle: string): unknown {
    this.lue = true;
    return CLES_PROTOTYPE.has(cle) ? undefined : this.#donnees[cle];
  }

  set(cle: string, valeur: unknown): void {
    if (CLES_PROTOTYPE.has(cle)) throw new Error(`session key "${cle}" is not allowed`);
    if (CLES_RESERVEES.has(cle)) throw new Error(`session key "${cle}" is reserved to ouvrirSession`);
    this.lue = true;
    this.modifiee = true;
    this.#donnees[cle] = valeur;
  }

  [ECRIRE_IDENTITE](cle: string, valeur: unknown): void {
    this.lue = true;
    this.modifiee = true;
    this.#donnees[cle] = valeur;
  }

  vider(): void {
    this.lue = true;
    this.modifiee = true;
    this.#donnees = sansPrototype({});
  }

  get vide(): boolean {
    return Object.keys(this.#donnees).length === 0;
  }

  contenu(): Record<string, unknown> {
    return { ...this.#donnees };
  }
}

export interface LigneUtilisateur {
  id?: number;
  username?: string;
  is_admin?: number;
  must_change_pwd?: number;
  session_min_ts?: number | null;
  suspended_at?: number | null;
  [colonne: string]: unknown;
}

/** Ce que la revalidation d'un flux lit du compte : plancher de session et suspension. */
export interface EtatMinSession {
  min: number | null;
  suspended_at?: number | null;
  is_admin?: number | null;
  pass_hash?: string | null;
  ident_provider_id?: string | null;
}

/** Ce qu'une session porte hors de l'identité du flux : échéance figée et méthode de connexion. */
export interface MetaSession {
  exp?: unknown;
  auth?: unknown;
}

/** Échéance figée et méthode de connexion d'une session. */
export function metaSession(session: Session): MetaSession {
  return { exp: session.get("_exp"), auth: session.get("_auth") };
}

/** False once the expiry frozen at opening has passed; absent (a session from before): no constraint. */
function echeanceRespectee(exp: number | undefined, maintenant: number): boolean {
  return exp === undefined || maintenant <= exp;
}

/** The session keys that decide its validity, read by their schema; `null` (traced by path, never the value) when one has another form. */
function readSessionState(valeurs: Readonly<Record<string, unknown>>): SessionState | null {
  const r = sessionStateSchema.safeParse(valeurs);
  if (r.success) return r.data;
  warnThrottled(
    "[auth] session payload refused",
    new Error(r.error.issues[0]?.path.join(".") ?? ""),
    journalDe("auth"),
  );
  return null;
}

/** Session floor of an account: 0 when absent, `null` (traced) when the value is not a number. */
function readSessionFloor(brut: unknown): number | null {
  const r = sessionFloorSchema.safeParse(brut);
  if (r.success) return r.data ?? 0;
  warnThrottled("[auth] session floor refused", new Error("session_min_ts"), journalDe("auth"));
  return null;
}

export interface DependancesSession {
  config(): unknown;
  utilisateur(uid: number): Promise<LigneUtilisateur | null | undefined>;
  revoquee(sid: string): Promise<boolean>;
  maintenant(): number;
  /** Méthode de connexion de la session encore admise pour ce compte ; une erreur refuse la session. */
  sessionAdmise?(auth: unknown, ligne: LigneUtilisateur): boolean | Promise<boolean>;
}

/** `security.session` of the configuration: maximum age (capped), tolerated idle time (0: none) and global cut-off. */
function reglages(config: unknown): { maxAge: number; idleTimeout: number; globalMin: number } {
  const s = configFileOf(config).security.session;
  return {
    maxAge: Math.min(s.max_age_sec, DUREE_MAX_SESSION_S),
    idleTimeout: s.idle_timeout_sec,
    globalMin: s.global_min_ts,
  };
}

/** `_session_validity_checks` : âge absolu, révocation globale, par compte, par `_sid`, inactivité ; vide la session sur refus. */
export async function validerSession(
  session: Session,
  uid: number,
  dep: DependancesSession,
): Promise<{ valide: boolean; ligne?: LigneUtilisateur }> {
  const { maxAge, idleTimeout, globalMin } = reglages(dep.config());
  const refus = () => {
    session.vider();
    return { valide: false };
  };
  const state = readSessionState({
    _login_ts: session.get("_login_ts"),
    _exp: session.get("_exp"),
    _sid: session.get("_sid"),
    _auth: session.get("_auth"),
    _last_activity_ts: session.get("_last_activity_ts"),
  });
  if (state === null) return refus();
  const loginTs = state._login_ts;
  const maintenant = dep.maintenant();
  if (maintenant - loginTs > maxAge) return refus();
  if (!echeanceRespectee(state._exp, maintenant)) return refus();
  if (globalMin > 0 && loginTs < globalMin) return refus();
  let ligne: LigneUtilisateur | null | undefined;
  try {
    ligne = await dep.utilisateur(uid);
    if (!ligne || compteSuspendu(ligne)) return refus();
    const accountFloor = readSessionFloor(ligne.session_min_ts);
    if (accountFloor === null || (accountFloor > 0 && loginTs < accountFloor)) return refus();
    if (dep.sessionAdmise && !(await dep.sessionAdmise(state._auth, ligne))) return refus();
  } catch (e) {
    warnThrottled("[auth] session validation: account lookup failed, session refused", e, journalDe("auth"));
    return refus();
  }
  if (state._sid) {
    try {
      if (await dep.revoquee(state._sid)) return refus();
    } catch (e) {
      if (!estTableAbsente(e)) {
        warnThrottled(
          "[auth] session validation: revocation lookup failed, session refused",
          e,
          journalDe("auth"),
        );
        return refus();
      }
    }
  }
  if (idleTimeout > 0) {
    const ecart = maintenant - (state._last_activity_ts || loginTs);
    if (ecart > idleTimeout) return refus();
    session.set("_last_activity_ts", maintenant);
  }
  return { valide: true, ligne };
}

/** Runs a lookup of the stream revalidation; a failure is traced (name and code only) then rethrown so the caller decides, never "kept". */
async function lookupOrThrow(lookup: () => Promise<boolean>): Promise<boolean> {
  try {
    return await lookup();
  } catch (e) {
    if (estErreurAnnulation(e)) throw e;
    const code = e instanceof Error && "code" in e && typeof e.code === "string" ? e.code : undefined;
    const safe = Object.assign(new Error(""), { name: e instanceof Error ? e.name : "non-error", code });
    warnThrottled("[auth] stream revalidation: lookup failed", safe, journalDe("auth"));
    throw e;
  }
}

/** `stream_session_still_valid` : revalidation d'un flux ouvert, sans inactivité ni écriture ; un échec des lectures (compte, révocation) est relancé à l'appelant, qui ferme le flux. */
export async function fluxEncoreValide(
  uid: number,
  loginTs: unknown,
  sid: unknown,
  dep: Omit<DependancesSession, "utilisateur"> & {
    sessionMinTs(uid: number): Promise<EtatMinSession | number | null | undefined>;
  },
  meta: MetaSession = {},
): Promise<boolean> {
  const state = readSessionState({ _login_ts: loginTs, _sid: sid, _exp: meta.exp, _auth: meta.auth });
  if (state === null) return false;
  const login = state._login_ts;
  const { maxAge, globalMin } = reglages(dep.config());
  const maintenant = dep.maintenant();
  if (maintenant - login > maxAge) return false;
  if (!echeanceRespectee(state._exp, maintenant)) return false;
  if (globalMin > 0 && login < globalMin) return false;
  const compteRefuse = await lookupOrThrow(async () => {
    const account = await dep.sessionMinTs(uid);
    if (account === undefined) return true;
    if (typeof account === "object" && account !== null && compteSuspendu(account)) return true;
    const min = typeof account === "object" && account !== null ? account.min : account;
    const m = readSessionFloor(min);
    if (m === null || (m > 0 && login < m)) return true;
    if (!dep.sessionAdmise) return false;
    const ligne: LigneUtilisateur =
      typeof account === "object" && account !== null
        ? {
            is_admin: account.is_admin ?? 0,
            ...(account.pass_hash === undefined ? {} : { pass_hash: account.pass_hash }),
            ...(account.ident_provider_id === undefined
              ? {}
              : { ident_provider_id: account.ident_provider_id }),
          }
        : {};
    return !(await dep.sessionAdmise(state._auth, ligne));
  });
  if (compteRefuse) return false;
  const sessionId = state._sid;
  return !(
    sessionId &&
    (await lookupOrThrow(async () => {
      try {
        return await dep.revoquee(sessionId);
      } catch (e) {
        if (estTableAbsente(e)) return false;
        throw e;
      }
    }))
  );
}
