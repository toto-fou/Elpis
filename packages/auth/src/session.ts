// SPDX-License-Identifier: MIT
/** packages/auth/src/session.ts — session de requête (lue / modifiée comme `Session` de Starlette) et portes de validité de deps.py. */
import {
  ErreurPython,
  estErreurAnnulation,
  warnThrottled,
  floatPy,
  intPy,
  journalDe,
  veritePy,
  getOu,
} from "@elpis/common";
import { estTableAbsente } from "@elpis/db";

import { sousObjet } from "./dict";
import { compteSuspendu } from "./etat-compte";
import { DUREE_MAX_SESSION_S } from "./revocations";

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

/** Faux si l'échéance figée à l'ouverture est dépassée ; absente (session d'avant) : pas de contrainte, illisible : refus. */
function echeanceRespectee(exp: unknown, maintenant: number): boolean {
  if (exp === undefined) return true;
  return typeof exp === "number" && Number.isFinite(exp) && maintenant <= exp;
}

export interface DependancesSession {
  config(): unknown;
  utilisateur(uid: number): Promise<LigneUtilisateur | null | undefined>;
  revoquee(sid: string): Promise<boolean>;
  maintenant(): number;
  /** Méthode de connexion de la session encore admise pour ce compte ; une erreur refuse la session. */
  sessionAdmise?(auth: unknown, ligne: LigneUtilisateur): boolean | Promise<boolean>;
}

function reglages(config: unknown): Record<string, unknown> {
  return sousObjet(sousObjet(config, "security"), "session");
}

/** `_session_validity_checks` : âge absolu, révocation globale, par compte, par `_sid`, inactivité ; vide la session sur refus. */
export async function validerSession(
  session: Session,
  uid: number,
  dep: DependancesSession,
): Promise<{ valide: boolean; ligne?: LigneUtilisateur }> {
  const cfg = reglages(dep.config());
  const maxAge = Math.min(intPy(getOu(cfg, "max_age_sec", 86400)), DUREE_MAX_SESSION_S);
  const inactivite = intPy(getOu(cfg, "idle_timeout_sec", 0));
  const minGlobal = floatPy(getOu(cfg, "global_min_ts", 0.0));
  const refus = () => {
    session.vider();
    return { valide: false };
  };
  const login = session.get("_login_ts");
  if (!veritePy(login)) return refus();
  const loginTs = typeof login === "number" || typeof login === "boolean" ? Number(login) : NaN;
  if (Number.isNaN(loginTs)) return refus();
  const maintenant = dep.maintenant();
  if (maintenant - loginTs > maxAge) return refus();
  if (!echeanceRespectee(session.get("_exp"), maintenant)) return refus();
  if (minGlobal > 0 && loginTs < minGlobal) return refus();
  let ligne: LigneUtilisateur | null | undefined;
  try {
    ligne = await dep.utilisateur(uid);
    if (!ligne || compteSuspendu(ligne)) return refus();
    const minCompte = floatPy(veritePy(ligne.session_min_ts) ? ligne.session_min_ts : 0.0);
    if (minCompte > 0 && loginTs < minCompte) return refus();
    if (dep.sessionAdmise && !(await dep.sessionAdmise(session.get("_auth"), ligne))) return refus();
  } catch (e) {
    warnThrottled("[auth] session validation: account lookup failed, session refused", e, journalDe("auth"));
    return refus();
  }
  const sid = session.get("_sid");
  if (veritePy(sid)) {
    try {
      if (await dep.revoquee(String(sid))) return refus();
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
  if (inactivite > 0) {
    const derniere = session.get("_last_activity_ts");
    const ecart = maintenant - (veritePy(derniere) ? Number(derniere) : loginTs);
    if (Number.isNaN(ecart) || ecart > inactivite) return refus();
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
  if (!veritePy(loginTs)) return false;
  let login: number;
  try {
    login = floatPy(loginTs);
  } catch (e) {
    if (e instanceof ErreurPython) return false;
    throw e;
  }
  const cfg = reglages(dep.config());
  const maxAge = Math.min(intPy(getOu(cfg, "max_age_sec", 86400)), DUREE_MAX_SESSION_S);
  const minGlobal = floatPy(getOu(cfg, "global_min_ts", 0.0));
  const maintenant = dep.maintenant();
  if (maintenant - login > maxAge) return false;
  if (!echeanceRespectee(meta.exp, maintenant)) return false;
  if (minGlobal > 0 && login < minGlobal) return false;
  const compteRefuse = await lookupOrThrow(async () => {
    const etat = await dep.sessionMinTs(uid);
    if (etat === undefined) return true;
    if (typeof etat === "object" && etat !== null && compteSuspendu(etat)) return true;
    const min = typeof etat === "object" && etat !== null ? etat.min : etat;
    const m = floatPy(veritePy(min) ? min : 0.0);
    if (m > 0 && login < m) return true;
    if (!dep.sessionAdmise) return false;
    const ligne: LigneUtilisateur =
      typeof etat === "object" && etat !== null
        ? {
            is_admin: etat.is_admin ?? 0,
            ...(etat.pass_hash === undefined ? {} : { pass_hash: etat.pass_hash }),
            ...(etat.ident_provider_id === undefined ? {} : { ident_provider_id: etat.ident_provider_id }),
          }
        : {};
    return !(await dep.sessionAdmise(meta.auth, ligne));
  });
  if (compteRefuse) return false;
  return !(
    veritePy(sid) &&
    (await lookupOrThrow(async () => {
      try {
        return await dep.revoquee(String(sid));
      } catch (e) {
        if (estTableAbsente(e)) return false;
        throw e;
      }
    }))
  );
}
