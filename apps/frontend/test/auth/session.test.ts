// SPDX-License-Identifier: MIT
/** apps/frontend/test/auth/session.test.ts — machine d'état de session, génération, nettoyage par propriétaire et multi-compte. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SessionManager } from "../../src/features/auth/session";
import { COMPTE_A, COMPTE_B } from "../aides";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("machine d'état", () => {
  it("inconnu → connecté → déconnecté, génération incrémentée à chaque frontière", () => {
    const s = new SessionManager();
    expect(s.state).toEqual({ status: "unknown", generation: 0 });
    s.open(COMPTE_A);
    expect(s.state).toMatchObject({ status: "signed_in", generation: 1 });
    s.open({ ...COMPTE_A, avatar: "x.png" });
    expect(s.generation).toBe(1);
    expect(s.account?.avatar).toBe("x.png");
    expect(s.end("logout")).toBe(true);
    expect(s.state).toEqual({ status: "signed_out", generation: 2, reason: "logout" });
    expect(s.end("expired")).toBe(false);
  });

  it("changement de compte sans déconnexion : nouvelle génération", () => {
    const s = new SessionManager();
    s.open(COMPTE_A);
    s.open(COMPTE_B);
    expect(s.generation).toBe(2);
  });

  it("premier me-lite déconnecté : pas de fin à traiter, génération gardée", () => {
    const s = new SessionManager();
    s.noteSignedOut();
    expect(s.state).toEqual({ status: "signed_out", generation: 0, reason: null });
  });

  it("expiration signalée par une génération révolue : ignorée", () => {
    const s = new SessionManager();
    s.open(COMPTE_A);
    const g = s.generation;
    s.end("logout");
    s.open(COMPTE_B);
    expect(s.signalExpiry(g)).toBe(false);
    expect(s.account?.id).toBe(2);
  });

  it("mot de passe à changer puis fermeture", () => {
    const s = new SessionManager();
    expect(s.requirePasswordChange()).toBe(true);
    expect(s.requirePasswordChange()).toBe(false);
    expect(s.end("password_change")).toBe(true);
  });
});

describe("propriétaires", () => {
  it("timers, intervalles et écouteurs libérés à la fin de la session", () => {
    const s = new SessionManager();
    s.open(COMPTE_A);
    const p = s.owner("test");
    const t = vi.fn();
    const i = vi.fn();
    const ecoute = vi.fn();
    p.timer(t, 1000);
    p.interval(i, 100);
    p.listen(document, "visibilitychange", ecoute);
    vi.advanceTimersByTime(250);
    expect(i).toHaveBeenCalledTimes(2);
    s.end("expired");
    expect(p.active).toBe(false);
    vi.advanceTimersByTime(5000);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(t).not.toHaveBeenCalled();
    expect(i).toHaveBeenCalledTimes(2);
    expect(ecoute).not.toHaveBeenCalled();
  });

  it("nettoyage multi-compte : les ressources de A ne survivent pas à l'ouverture de B", () => {
    const s = new SessionManager();
    s.open(COMPTE_A);
    const fermeture = vi.fn();
    const pA = s.owner("sse");
    pA.add(fermeture);
    s.open(COMPTE_B);
    expect(fermeture).toHaveBeenCalledTimes(1);
    const pB = s.owner("sse");
    expect(pB.active).toBe(true);
    expect(pB.generation).toBe(2);
  });

  it("une minuterie échue se retire, un ajout après libération s'exécute tout de suite", () => {
    const s = new SessionManager();
    const p = s.owner("x");
    const t = vi.fn();
    p.timer(t, 10);
    vi.advanceTimersByTime(10);
    expect(t).toHaveBeenCalledTimes(1);
    p.release();
    const tard = vi.fn();
    p.add(tard);
    expect(tard).toHaveBeenCalledTimes(1);
  });

  it("un nettoyage qui lève n'empêche pas les autres", () => {
    const s = new SessionManager();
    const p = s.owner("x");
    const ok = vi.fn();
    const erreur = vi.spyOn(console, "error").mockImplementation(() => {});
    p.add(() => {
      throw new Error("boum");
    });
    p.add(ok);
    p.release();
    expect(ok).toHaveBeenCalled();
    expect(erreur).toHaveBeenCalled();
    erreur.mockRestore();
  });
});
