// SPDX-License-Identifier: MIT
/** apps/frontend/test/auth/garde-session.test.ts — garde de session unique : toasts et carte de connexion d'une fin subie, contrôle « la session de départ vit encore ». */
import { describe, expect, it } from "vitest";

import { brancherAffichageSession, capturerSession } from "../../src/features/auth/garde-session";
import { GestionnaireSession } from "../../src/features/auth/session";
import { COMPTE_A, COMPTE_B, sessionDeTest } from "../aides";

function brancher(session: GestionnaireSession) {
  const toasts: { message: string; type: string | undefined; duree: number | undefined }[] = [];
  const etat = { detache: 0, mdpDejaPose: false };
  const garde = brancherAffichageSession({
    session,
    showToast: (message, type, options) => toasts.push({ message, type, duree: options?.duration }),
    deconnecterAffichage: () => etat.detache++,
    exigerMotDePasse: () => {
      if (etat.mdpDejaPose) return false;
      etat.mdpDejaPose = true;
      return true;
    },
  });
  return { garde, toasts, etat };
}

describe("affichage d'une fin de session subie", () => {
  it("expiration : toast d'avertissement de 12 s, puis carte de connexion", () => {
    const session = sessionDeTest();
    const { toasts, etat } = brancher(session);
    session.signalerExpiration(session.generation);
    expect(toasts).toEqual([
      {
        message: "Session expirée — reconnectez-vous. Les modifications non enregistrées seront perdues.",
        type: "warning",
        duree: 12000,
      },
    ]);
    expect(etat.detache).toBe(1);
  });

  it("déconnexion volontaire : ni toast ni détachement", () => {
    const session = sessionDeTest();
    const { toasts, etat } = brancher(session);
    session.fermer("deconnexion");
    expect(toasts).toEqual([]);
    expect(etat.detache).toBe(0);
  });

  it("changement de mot de passe exigé : un toast la première fois, la carte à chaque fois", () => {
    const session = sessionDeTest();
    const { toasts, etat } = brancher(session);
    session.motDePasseAChanger();
    expect(toasts).toEqual([
      {
        message: "Votre mot de passe doit être changé avant de continuer.",
        type: "warning",
        duree: undefined,
      },
    ]);
    expect(etat.detache).toBe(1);
  });

  it("une fin sans session connectée avant elle n'affiche rien", () => {
    const session = new GestionnaireSession();
    const { toasts, etat } = brancher(session);
    session.motDePasseAChanger();
    session.fermer("expiration");
    expect(toasts).toEqual([]);
    expect(etat.detache).toBe(0);
  });

  it("handleSessionExpired répété (SSE, WebSocket, XHR) : un toast, la carte détachée à chaque appel", () => {
    const session = sessionDeTest();
    const { garde, toasts, etat } = brancher(session);
    garde.handleSessionExpired();
    garde.handleSessionExpired();
    expect(toasts).toHaveLength(1);
    expect(etat.detache).toBe(3);
    expect(session.etat).toMatchObject({ statut: "deconnecte", raison: "expiration" });
  });
});

describe("capturerSession", () => {
  it("vraie tant que la session de départ vit", () => {
    const session = sessionDeTest();
    expect(capturerSession(session)()).toBe(true);
  });

  it("même compte reconnecté : la génération est gardée, donc vraie", () => {
    const session = sessionDeTest();
    const vivante = capturerSession(session);
    session.ouvrir(COMPTE_A);
    expect(vivante()).toBe(true);
  });

  it("autre compte : fausse pour la capture de l'ancien, vraie pour la nouvelle", () => {
    const session = sessionDeTest();
    const ancienne = capturerSession(session);
    session.ouvrir(COMPTE_B);
    expect(ancienne()).toBe(false);
    expect(capturerSession(session)()).toBe(true);
  });

  it("déconnexion : fausse, y compris pour une capture prise après", () => {
    const session = sessionDeTest();
    const vivante = capturerSession(session);
    session.fermer("expiration");
    expect(vivante()).toBe(false);
    expect(capturerSession(session)()).toBe(false);
  });

  it("sans session (usage isolé) : toujours vraie", () => {
    expect(capturerSession(undefined)()).toBe(true);
    expect(capturerSession(null)()).toBe(true);
  });
});
