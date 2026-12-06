// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/auth/garde-session.ts — garde de session unique : affichage d'une fin subie (toasts, carte de connexion) et contrôle « la session de départ vit encore ». */
import { getCurrentScope, onScopeDispose } from "vue";

import type { GestionnaireSession } from "./session";

type Toast = (message: string, type?: string, options?: { duration?: number }) => void;

interface DependancesAffichage {
  readonly session: GestionnaireSession;
  readonly showToast: Toast;
  /** Bascule l'affichage sur la carte de connexion (`user = null`). */
  readonly deconnecterAffichage: () => void;
  /** 403 `must_change_password` : carte de changement ; vrai si l'état vient de changer (toast à faire). */
  readonly exigerMotDePasse: () => boolean;
}

const MESSAGE_EXPIRATION =
  "Session expirée — reconnectez-vous. Les modifications non enregistrées seront perdues.";

/** Fin subie vue par n'importe quel client (401, SSE, 403 de mot de passe) : un toast par session, affichage détaché ; rend `handleSessionExpired` (SSE, WebSocket, XHR). */
export function brancherAffichageSession(dep: DependancesAffichage): { handleSessionExpired(): void } {
  dep.session.surChangement((etat, precedent) => {
    if (precedent.statut !== "connecte") return;
    if (etat.statut === "deconnecte" && etat.raison === "expiration") {
      dep.showToast(MESSAGE_EXPIRATION, "warning", { duration: 12000 });
      dep.deconnecterAffichage();
    } else if (etat.statut === "mot_de_passe_a_changer") {
      if (dep.exigerMotDePasse())
        dep.showToast("Votre mot de passe doit être changé avant de continuer.", "warning");
      dep.deconnecterAffichage();
    }
  });
  return {
    handleSessionExpired(): void {
      dep.session.fermer("expiration");
      dep.deconnecterAffichage();
    },
  };
}

/** Capte la session courante : le contrôle rendu est vrai tant que la génération est la même et qu'un compte est connecté ; sans session (tests, usage isolé), toujours vrai. */
export function capturerSession(session: GestionnaireSession | null | undefined): () => boolean {
  if (!session) return () => true;
  const generation = session.generation;
  return () => session.estCourante(generation) && session.compte !== null;
}

/** Calls `fn` at each change of session generation (logout, another account, expiry), until the current effect scope ends; without a session, never. */
export function onGenerationChange(session: GestionnaireSession | null | undefined, fn: () => void): void {
  if (!session) return;
  const stop = session.surChangement((etat, precedent) => {
    if (etat.generation !== precedent.generation) fn();
  });
  if (getCurrentScope()) onScopeDispose(stop);
}
