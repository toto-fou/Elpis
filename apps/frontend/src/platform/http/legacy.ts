// SPDX-License-Identifier: MIT
/** apps/frontend/src/platform/http/legacy.ts — `fetchAuth` des scripts historiques (Response ou `null`), sur la session TS ; l'affichage des fins de session est dans `features/auth/garde-session.ts`. */
import type { GestionnaireSession } from "../../features/auth/session";
import type { Fetch } from "./client";
import { estAbandon } from "./client";
import { noterHeureServeur } from "../horloge";

export type Toast = (message: string, type?: string, options?: { duration?: number }) => void;

interface DependancesHttpLegacy {
  readonly session: GestionnaireSession;
  readonly showToast: Toast;
  /** Bascule l'affichage sur la carte de connexion (`user = null`). */
  readonly deconnecterAffichage: () => void;
  /** Fin de session sur un 401 (garde de session : ferme, détache l'affichage). */
  readonly handleSessionExpired: () => void;
  readonly fetch?: Fetch;
}

interface OptionsFetchAuth extends RequestInit {
  /** L'appelant qui abandonne sa requête veut voir l'AbortError, pas un `null`. */
  readonly rethrowAbort?: boolean;
}

export interface HttpLegacy {
  fetchAuth(url: string, options?: OptionsFetchAuth, soft?: boolean): Promise<Response | null>;
}

export function creerHttpLegacy(dep: DependancesHttpLegacy): HttpLegacy {
  const faireFetch: Fetch = dep.fetch ?? ((u, i) => globalThis.fetch(u, i));
  const handleSessionExpired = dep.handleSessionExpired;

  async function fetchAuth(
    url: string,
    options: OptionsFetchAuth = {},
    soft = false,
  ): Promise<Response | null> {
    const { rethrowAbort, ...init } = options;
    const generation = dep.session.generation;
    let res: Response;
    try {
      res = await faireFetch(url, { credentials: "same-origin", ...init });
    } catch (e) {
      if (estAbandon(e)) {
        if (rethrowAbort) throw e;
        return null;
      }
      if (!soft) dep.showToast("Erreur réseau", "error");
      return null;
    }
    noterHeureServeur(res.headers?.get("date"));
    if (!dep.session.estCourante(generation)) return null;
    if (res.status === 401) {
      handleSessionExpired();
      return null;
    }
    if (res.status === 403) {
      let detail: unknown = null;
      try {
        const corps: unknown = await res.clone().json();
        if (corps !== null && typeof corps === "object") detail = (corps as { detail?: unknown }).detail;
      } catch {
        detail = null;
      }
      if (detail === "must_change_password") {
        dep.session.motDePasseAChanger();
        dep.deconnecterAffichage();
        return null;
      }
    }
    return res;
  }

  return { fetchAuth };
}
