// SPDX-License-Identifier: MIT
/** apps/frontend/src/platform/http/legacy.ts — `fetchAuth` (Response ou `null`) réservé à Studio, zone gelée (lint : `ZONES_HTTP_LEGACY`), sur la session TS ; `showToast` et `deconnecterAffichage` ne servent qu'à lui ; l'affichage des fins de session est dans `features/auth/garde-session.ts`. */
import type { GestionnaireSession } from "../../features/auth/session";
import type { Fetch } from "./client";
import { estAbandon } from "./client";
import { noterHeureServeur } from "../horloge";

type Toast = (message: string, type?: string, options?: { duration?: number }) => void;

interface DependancesHttpLegacy {
  readonly session: GestionnaireSession;
  readonly showToast: Toast;
  /** Bascule l'affichage sur la carte de connexion (`user = null`). */
  readonly deconnecterAffichage: () => void;
  /** Fin de session sur un 401 (garde de session : ferme, détache l'affichage). */
  readonly handleSessionExpired: () => void;
  readonly fetch?: Fetch;
}

export interface HttpLegacy {
  fetchAuth(url: string, options?: RequestInit, soft?: boolean): Promise<Response | null>;
}

export function creerHttpLegacy(dep: DependancesHttpLegacy): HttpLegacy {
  const faireFetch: Fetch = dep.fetch ?? ((u, i) => globalThis.fetch(u, i));
  const handleSessionExpired = dep.handleSessionExpired;

  async function fetchAuth(url: string, init: RequestInit = {}, soft = false): Promise<Response | null> {
    const generation = dep.session.generation;
    let res: Response;
    try {
      res = await faireFetch(url, { credentials: "same-origin", ...init });
    } catch (e) {
      if (estAbandon(e)) return null;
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
