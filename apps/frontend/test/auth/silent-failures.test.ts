// SPDX-License-Identifier: MIT
/** apps/frontend/test/auth/silent-failures.test.ts — login screens: a failed request shows the existing error line or notice, never a blank or frozen card. */
import { ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setupAuth } from "../../src/features/auth/auth";
import type { CtxAuth, UtilisateurAffiche } from "../../src/features/auth/auth";
import { GestionnaireSession } from "../../src/features/auth/session";
import { setupSso } from "../../src/features/auth/sso";
import type { EnvSso } from "../../src/features/auth/sso";
import { ClientHttp } from "../../src/platform/http/client";
import { brancherAffichageSession } from "../../src/features/auth/garde-session";
import { journal } from "../../src/platform/journal";
import { json } from "../aides";

beforeEach(() => {
  vi.spyOn(journal, "avertir").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

function monter(fetch: (u: string, i?: RequestInit) => Promise<Response>, loadUsers?: () => Promise<void>) {
  const session = new GestionnaireSession();
  const http = new ClientHttp(session, fetch);
  const refs = {
    user: ref<UtilisateurAffiche | null>(null),
    isAdminView: ref(false),
    messages: ref<unknown[]>([]),
    currentChatId: ref<unknown>(null),
    isStreaming: ref(false),
  };
  const toasts: { message: string; type?: string }[] = [];
  const showToast = (message: string, type?: string): void => void toasts.push({ message, type });
  const deconnecterAffichage = (): void => {
    refs.user.value = null;
  };
  brancherAffichageSession({
    session,
    showToast,
    deconnecterAffichage,
    exigerMotDePasse: () => true,
  });
  const ctx: CtxAuth = { showToast, ...(loadUsers ? { loadUsers } : {}) };
  const auth = setupAuth(refs, ctx, { session, http, fenetre: { location: { href: "/" } } });
  return { auth, toasts };
}

describe("me-lite at start", () => {
  it("unreachable server: the login card says so", async () => {
    const { auth } = monter(() => Promise.reject(new TypeError("Failed to fetch")));
    await auth.checkAuth();
    expect(auth.loginError.value).toBe("Serveur injoignable — vérifiez votre connexion réseau.");
    expect(auth.sessionEnAttente.value).toBe(false);
  });

  it("server error: the login card says the service is unavailable", async () => {
    const { auth } = monter(() => Promise.resolve(json({}, 503)));
    await auth.checkAuth();
    expect(auth.loginError.value).toBe(
      "Service momentanément indisponible. Réessayez dans un instant, ou demandez à votre administrateur si le problème persiste.",
    );
  });
});

describe("login submit", () => {
  it("server error: the credentials were not checked, the administrator is named, no status code", async () => {
    const { auth } = monter(() =>
      Promise.resolve(json({ detail: "Traceback (most recent call last)" }, 500)),
    );
    auth.loginForm.value = { username: "alice", password: "pw" };
    await auth.login();
    expect(auth.loginError.value).toBe(
      "Service momentanément indisponible. Vos identifiants n’ont pas été vérifiés — réessayez dans un instant, ou demandez à votre administrateur si le problème persiste.",
    );
  });
});

describe("refresh started after an action", () => {
  it("a rejected user-list reload shows an error notice and a trace", async () => {
    const { auth, toasts } = monter(
      () => Promise.resolve(json({ ok: true })),
      () => Promise.reject(new Error("boom")),
    );
    auth.newUserForm.value = { username: "bob", password: "pw", role: "user" };
    await auth.createUserAdmin();
    await vi.waitFor(() => expect(toasts.at(-1)?.type).toBe("error"));
    expect(toasts.at(-1)?.message).toContain("Actualisation impossible");
  });
});

describe("SSO link proof", () => {
  async function lireAvec(reponse: () => Promise<Response>) {
    const env: EnvSso = {
      origine: () => "https://elpis.example.test",
      chemin: () => "/",
      recherche: () => "?auth_link=1",
      naviguer: vi.fn(),
      remplacerUrl: vi.fn(),
    };
    const http = new ClientHttp(new GestionnaireSession(), reponse);
    const sso = setupSso(http, { rechargerConfig: () => Promise.resolve() }, env);
    await sso.lireRetour();
    return sso.authRetour.value;
  }
  const MESSAGE = "La connexion n'a pas abouti. Réessayez ou demandez à votre administrateur.";

  it("a network failure or a server error shows the generic connection message", async () => {
    expect(await lireAvec(() => Promise.reject(new TypeError("down")))).toEqual({
      message: MESSAGE,
      reference: null,
    });
    expect(await lireAvec(async () => json({}, 500))).toEqual({ message: MESSAGE, reference: null });
  });

  it("a refused request (403) adds no message", async () => {
    expect(await lireAvec(async () => json({ detail: "x" }, 403))).toBeNull();
  });
});
