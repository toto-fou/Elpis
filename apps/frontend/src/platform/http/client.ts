// SPDX-License-Identifier: MIT
/** apps/frontend/src/platform/http/client.ts — client REST typé : génération de session, statuts classés en `ApiResult`, JSON validé par Zod. */
import type { ZodType } from "zod";

import type { GestionnaireSession } from "../../features/auth/session";
import { noterHeureServeur } from "../horloge";
import { journal } from "../journal";
import { decoderErreur } from "./resultat";
import type { ApiResult } from "./resultat";

export type Fetch = (entree: string, init?: RequestInit) => Promise<Response>;

interface OptionsAppel {
  /** Un 401 ne termine pas la session (connexion : identifiants refusés). */
  readonly sans401?: boolean;
  /** Corps JSON : pose `Content-Type: application/json` (sauf si l'appelant l'a fixé) et sérialise la valeur ; l'emporte sur `init.body`. */
  readonly json?: unknown;
}

interface OptionsRequete<T> extends OptionsAppel {
  /** Schéma de la réponse ; absent : corps ignoré (204 ou réponse sans intérêt). */
  readonly schema?: ZodType<T>;
}

type Lecteur<T> = (rep: Response) => Promise<T>;

/** Path of a URL without its query string (safe to log). */
function chemin(url: string): string {
  return url.split(/[?#]/)[0] ?? "";
}

export function estAbandon(e: unknown): boolean {
  return typeof e === "object" && e !== null && (e as { name?: unknown }).name === "AbortError";
}

export class ClientHttp {
  readonly #fetch: Fetch;
  readonly session: GestionnaireSession;

  constructor(session: GestionnaireSession, fetchImpl?: Fetch) {
    this.session = session;
    this.#fetch = fetchImpl ?? ((u, i) => globalThis.fetch(u, i));
  }

  /** Une requête JSON, jamais rejouée ; la réponse d'une génération révolue est rendue `perime`, sans effet sur la session. */
  async requete<T = undefined>(
    url: string,
    init: RequestInit = {},
    opts: OptionsRequete<T> = {},
  ): Promise<ApiResult<T>> {
    const { schema } = opts;
    if (!schema) return this.#appel(url, init, opts, () => Promise.resolve(undefined as T));
    return this.#appel(url, init, opts, (rep) => rep.text()).then((r) => this.#decoder(url, r, schema));
  }

  /** Corps texte de la réponse (le détail d'erreur d'un 4xx en texte brut est dans `erreur.brut`). */
  texte(url: string, init: RequestInit = {}, opts: OptionsAppel = {}): Promise<ApiResult<string>> {
    return this.#appel(url, init, opts, (rep) => rep.text());
  }

  /** Corps binaire de la réponse ; les en-têtes (`X-Mtime`, `Content-Range`…) sont dans `entetes` du résultat. */
  octets(url: string, init: RequestInit = {}, opts: OptionsAppel = {}): Promise<ApiResult<Blob>> {
    return this.#appel(url, init, opts, (rep) => rep.blob());
  }

  /** La `Response` elle-même, corps non lu, après les contrôles de statut et de session (lecture partielle d'un flux). */
  reponse(url: string, init: RequestInit = {}, opts: OptionsAppel = {}): Promise<ApiResult<Response>> {
    return this.#appel(url, init, opts, (rep) => Promise.resolve(rep), false);
  }

  async #appel<T>(
    url: string,
    init: RequestInit,
    opts: OptionsAppel,
    lire: Lecteur<T>,
    verifierApres = true,
  ): Promise<ApiResult<T>> {
    const generation = this.session.generation;
    let rep: Response;
    try {
      rep = await this.#fetch(url, { credentials: "same-origin", ...this.#corps(init, opts) });
    } catch (e) {
      return this.#exception(e, generation);
    }
    noterHeureServeur(rep.headers?.get("date"));
    if (!this.session.estCourante(generation)) return { type: "perime" };
    if (rep.status === 401 && !opts.sans401) {
      this.session.signalerExpiration(generation);
      return { type: "expiration", statut: 401 };
    }
    if (!rep.ok) return this.#echec(url, rep, generation);
    let valeur: T;
    try {
      valeur = await lire(rep);
    } catch (e) {
      return this.#exception(e, generation);
    }
    if (verifierApres && !this.session.estCourante(generation)) return { type: "perime" };
    return { type: "ok", statut: rep.status, valeur, entetes: rep.headers };
  }

  /** A fetch or body read that threw: stale once the session has changed, else an abort or a network loss. */
  #exception(e: unknown, generation: number): ApiResult<never> {
    if (!this.session.estCourante(generation)) return { type: "perime" };
    if (estAbandon(e)) return { type: "annulation" };
    return { type: "reseau", raison: e instanceof Error ? e.message : String(e) };
  }

  #corps(init: RequestInit, opts: OptionsAppel): RequestInit {
    if (!("json" in opts)) return init;
    const entetes = new Headers(init.headers);
    if (!entetes.has("content-type")) entetes.set("content-type", "application/json");
    return { ...init, headers: entetes, body: JSON.stringify(opts.json) };
  }

  /** Décode le texte lu par `requete` : JSON illisible ou hors schéma rendu `invalide`, consigné (une fois par minute et par route). */
  #decoder<T>(url: string, r: ApiResult<string>, schema: ZodType<T>): ApiResult<T> {
    if (r.type !== "ok") return r;
    let brut: unknown;
    try {
      brut = JSON.parse(r.valeur);
    } catch (e) {
      journal.avertir(`[http] unreadable JSON from ${chemin(url)}`, e);
      return { type: "invalide", statut: r.statut, raison: "JSON illisible" };
    }
    const v = schema.safeParse(brut);
    if (!v.success) {
      journal.warnThrottled(
        `http:schema:${chemin(url)}`,
        `[http] response from ${chemin(url)} does not match its schema`,
        v.error.message,
      );
      return { type: "invalide", statut: r.statut, raison: v.error.message };
    }
    return { type: "ok", statut: r.statut, valeur: v.data, entetes: r.entetes };
  }

  async #echec<T>(url: string, rep: Response, generation: number): Promise<ApiResult<T>> {
    const texte = await rep.text().catch((e: unknown) => {
      journal.debug(`[http] error body unreadable from ${chemin(url)}`, e);
      return "";
    });
    if (!this.session.estCourante(generation)) return { type: "perime" };
    journal.warnThrottled(
      `http:${rep.status}:${chemin(url)}`,
      `[http] HTTP ${rep.status} from ${chemin(url)}`,
    );
    const erreur = decoderErreur(texte, rep.headers.get("content-type"));
    if (rep.status === 401) return { type: "requete", statut: 401, erreur };
    if (rep.status === 403) {
      const motDePasseAChanger = erreur.detail === "must_change_password";
      if (motDePasseAChanger) this.session.motDePasseAChanger();
      return { type: "refus", statut: 403, erreur, motDePasseAChanger };
    }
    if (rep.status === 409) return { type: "conflit", statut: 409, erreur };
    if (rep.status >= 500) return { type: "serveur", statut: rep.status, erreur };
    return { type: "requete", statut: rep.status, erreur, entetes: rep.headers };
  }
}
