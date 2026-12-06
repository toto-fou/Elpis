// SPDX-License-Identifier: MIT
/** apps/frontend/src/platform/http/resultat.ts — `ApiResult<T>` : issue typée d'un appel REST et décodage des erreurs `{"detail"}` et 422. */
import { schemaErreur422, schemaErreurApi } from "@elpis/contracts";
import type { ValidationIssue } from "@elpis/contracts";

import { journal } from "../journal";

/** Détail lisible d'une erreur : texte du serveur, ou `null` (corps non JSON, `detail` non texte). */
interface ErreurDecodee {
  readonly detail: string | null;
  readonly brut: unknown;
  readonly validation: readonly ValidationIssue[] | null;
}

export type ApiResult<T> =
  | { readonly type: "ok"; readonly statut: number; readonly valeur: T; readonly entetes: Headers }
  | { readonly type: "expiration"; readonly statut: 401 }
  | {
      readonly type: "refus";
      readonly statut: 403;
      readonly erreur: ErreurDecodee;
      readonly motDePasseAChanger: boolean;
    }
  | { readonly type: "conflit"; readonly statut: 409; readonly erreur: ErreurDecodee }
  | {
      readonly type: "requete";
      readonly statut: number;
      readonly erreur: ErreurDecodee;
      /** En-têtes de la réponse (`Retry-After` d'un 429). */
      readonly entetes?: Headers;
    }
  | { readonly type: "serveur"; readonly statut: number; readonly erreur: ErreurDecodee }
  | { readonly type: "invalide"; readonly statut: number; readonly raison: string }
  | { readonly type: "annulation" }
  | { readonly type: "reseau"; readonly raison: string }
  | { readonly type: "perime" };

/** Échec dont l'issue côté serveur est inconnue : une mutation ne doit jamais être rejouée automatiquement. */
export function estAmbigu(r: ApiResult<unknown>): boolean {
  return r.type === "reseau" || r.type === "serveur" || r.type === "annulation" || r.type === "perime";
}

/** Adaptateur pour les appelants historiques : la valeur, ou `null` pour toute autre issue. */
export function valeurOuNull<T>(r: ApiResult<T>): T | null {
  return r.type === "ok" ? r.valeur : null;
}

function texteValidation(liste: readonly ValidationIssue[]): string {
  return liste.map((e) => (e.loc.length ? `${e.loc.join(".")} : ${e.msg}` : e.msg)).join(" ; ");
}

/** Décode le corps d'une réponse d'erreur : `{"detail": texte}`, 422 de validation, ou texte brut (500 non rattrapé). */
export function decoderErreur(texte: string, typeContenu: string | null): ErreurDecodee {
  if (!typeContenu || !typeContenu.toLowerCase().includes("json")) {
    return { detail: null, brut: texte, validation: null };
  }
  let brut: unknown;
  try {
    brut = JSON.parse(texte);
  } catch (e) {
    journal.debug("[http] error body announced as JSON is not JSON", e);
    return { detail: null, brut: texte, validation: null };
  }
  const v422 = schemaErreur422.safeParse(brut);
  if (v422.success) return { detail: texteValidation(v422.data.detail), brut, validation: v422.data.detail };
  const api = schemaErreurApi.safeParse(brut);
  if (api.success && typeof api.data.detail === "string") {
    return { detail: api.data.detail, brut, validation: null };
  }
  return { detail: null, brut, validation: null };
}

const SUITE = "Réessayez, ou demandez à votre administrateur si le problème persiste.";
const PANNE_SERVEUR = "Le serveur a rencontré un problème. " + SUITE;

/** Message d'interface pour une issue en échec (toasts des appelants historiques). */
export function messageErreur(r: ApiResult<unknown>): string {
  switch (r.type) {
    case "ok":
      return "";
    case "expiration":
      return "Session expirée";
    case "refus":
      return r.erreur.detail ?? "Accès refusé";
    case "conflit":
      return r.erreur.detail ?? "Conflit";
    case "requete":
      return r.erreur.detail ?? "Requête refusée.";
    case "serveur":
      return PANNE_SERVEUR;
    case "invalide":
      return "Réponse inattendue du serveur. " + SUITE;
    case "annulation":
      return "Requête annulée";
    case "reseau":
      return "Erreur réseau";
    case "perime":
      return "";
  }
}

export interface OptionsMessage {
  /** Un refus du serveur donne son `detail` (sinon le texte de repli). */
  readonly detail?: boolean;
  /** Texte d'une coupure réseau quand l'écran a le sien (sinon « Erreur réseau »). */
  readonly reseau?: string;
  /** Mutation whose outcome is unknown (server failure, unreadable answer): this text instead of the fallback. */
  readonly unconfirmed?: string;
}

/** Screen text of a failed outcome, or `null` when there is nothing to add (session end or forced password change already shown by the guard, stale answer, aborted request). */
export function messageEchec(r: ApiResult<unknown>, repli: string, opts: OptionsMessage = {}): string | null {
  switch (r.type) {
    case "ok":
    case "expiration":
    case "perime":
    case "annulation":
      return null;
    case "reseau":
      return opts.reseau ?? "Erreur réseau";
    case "refus":
    case "conflit":
    case "requete":
      if (r.type === "refus" && r.motDePasseAChanger) return null;
      return (opts.detail ? r.erreur.detail : null) ?? repli;
    case "serveur":
    case "invalide":
      return opts.unconfirmed ?? repli;
  }
}
