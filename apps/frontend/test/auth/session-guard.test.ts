// SPDX-License-Identifier: MIT
/** apps/frontend/test/auth/session-guard.test.ts — garde de session unique : toasts et carte de connexion d'une fin subie, contrôle « la session de départ vit encore ». */
import { describe, expect, it } from "vitest";

import { attachSessionDisplay, captureSession } from "../../src/features/auth/session-guard";
import { SessionManager } from "../../src/features/auth/session";
import { COMPTE_A, COMPTE_B, sessionDeTest } from "../aides";

function brancher(session: SessionManager) {
  const toasts: { message: string; type: string | undefined; duree: number | undefined }[] = [];
  const etat = { detache: 0, mdpDejaPose: false };
  const garde = attachSessionDisplay({
    session,
    showToast: (message, type, options) => toasts.push({ message, type, duree: options?.duration }),
    showSignedOut: () => etat.detache++,
    showPasswordChange: () => {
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
    session.signalExpiry(session.generation);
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
    session.end("logout");
    expect(toasts).toEqual([]);
    expect(etat.detache).toBe(0);
  });

  it("changement de mot de passe exigé : un toast la première fois, la carte à chaque fois", () => {
    const session = sessionDeTest();
    const { toasts, etat } = brancher(session);
    session.requirePasswordChange();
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
    const session = new SessionManager();
    const { toasts, etat } = brancher(session);
    session.requirePasswordChange();
    session.end("expired");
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
    expect(session.state).toMatchObject({ status: "signed_out", reason: "expired" });
  });
});

describe("capturerSession", () => {
  it("vraie tant que la session de départ vit", () => {
    const session = sessionDeTest();
    expect(captureSession(session)()).toBe(true);
  });

  it("même compte reconnecté : la génération est gardée, donc vraie", () => {
    const session = sessionDeTest();
    const vivante = captureSession(session);
    session.open(COMPTE_A);
    expect(vivante()).toBe(true);
  });

  it("autre compte : fausse pour la capture de l'ancien, vraie pour la nouvelle", () => {
    const session = sessionDeTest();
    const ancienne = captureSession(session);
    session.open(COMPTE_B);
    expect(ancienne()).toBe(false);
    expect(captureSession(session)()).toBe(true);
  });

  it("déconnexion : fausse, y compris pour une capture prise après", () => {
    const session = sessionDeTest();
    const vivante = captureSession(session);
    session.end("expired");
    expect(vivante()).toBe(false);
    expect(captureSession(session)()).toBe(false);
  });

  it("sans session (usage isolé) : toujours vraie", () => {
    expect(captureSession(undefined)()).toBe(true);
    expect(captureSession(null)()).toBe(true);
  });
});
