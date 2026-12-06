// SPDX-License-Identifier: MIT
/** apps/frontend/test/auth/auth.test.ts — `setupAuth` porté : me-lite, connexion (statuts), réponse tardive, déconnexion volontaire. */
import { ref, watch } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DELAI_SESSION_MS, setupAuth } from "../../src/features/auth/auth";
import type { CtxAuth, FenetreElpis, UtilisateurAffiche } from "../../src/features/auth/auth";
import { GestionnaireSession } from "../../src/features/auth/session";
import { ClientHttp } from "../../src/platform/http/client";
import { brancherAffichageSession } from "../../src/features/auth/garde-session";
import { fetchManuel, json, texte } from "../aides";

const MOI_A = { logged_in: true, id: 1, username: "alice", is_admin: false, role: "user", avatar: null };

function monter(
  fetch: (u: string, i?: RequestInit) => Promise<Response>,
  fenetre: Partial<FenetreElpis> = {},
) {
  const session = new GestionnaireSession();
  const http = new ClientHttp(session, fetch);
  const refs = {
    user: ref<UtilisateurAffiche | null>(null),
    isAdminView: ref(false),
    messages: ref<unknown[]>(["m"]),
    currentChatId: ref<unknown>("c1"),
    isStreaming: ref(true),
  };
  const toasts: string[] = [];
  const showToast = (m: string) => toasts.push(m);
  const deconnecterAffichage = (): void => {
    refs.user.value = null;
  };
  brancherAffichageSession({
    session,
    showToast,
    deconnecterAffichage,
    exigerMotDePasse: () => true,
  });
  const resetChat = vi.fn();
  const ctx: CtxAuth = {
    showToast,
    loadChatsList: vi.fn(),
    loadSettingsData: vi.fn(),
    loadSandboxFiles: vi.fn(),
    resetChatOnLogout: resetChat,
  };
  const fen: FenetreElpis = { location: { href: "/" }, ...fenetre };
  const auth = setupAuth(refs, ctx, { session, http, fenetre: fen });
  return { session, refs, toasts, auth, ctx, resetChat };
}

const reponses =
  (table: Record<string, () => Response>) =>
  (u: string): Promise<Response> => {
    const f = table[u];
    return f ? Promise.resolve(f()) : Promise.reject(new TypeError("Failed to fetch"));
  };

describe("checkAuth", () => {
  it("connecté : compte affiché, session ouverte, chargements lancés", async () => {
    const { auth, refs, session, ctx } = monter(reponses({ "/api/me-lite": () => json(MOI_A) }));
    await auth.checkAuth();
    expect(refs.user.value).toEqual({
      id: 1,
      username: "alice",
      is_admin: false,
      role: "user",
      avatar: null,
      password_managed: false,
    });
    expect(session.compte?.id).toBe(1);
    expect(ctx.loadChatsList).toHaveBeenCalled();
  });

  it("mot de passe à changer, puis déconnecté", async () => {
    const a = monter(
      reponses({
        "/api/me-lite": () => json({ logged_in: false, must_change_password: true, id: 1, username: "a" }),
      }),
    );
    await a.auth.checkAuth();
    expect(a.auth.mustChangePassword.value).toBe(true);
    expect(a.session.etat.statut).toBe("mot_de_passe_a_changer");
    const b = monter(reponses({ "/api/me-lite": () => json({ logged_in: false }) }));
    await b.auth.checkAuth();
    expect(b.refs.user.value).toBeNull();
    expect(b.session.etat).toMatchObject({ statut: "deconnecte", raison: null });
  });

  it("me-lite parti avant une déconnexion : jamais réinjecté", async () => {
    const m = fetchManuel();
    const { auth, refs, session } = monter(m.fetch);
    session.ouvrir({ id: 1, username: "alice", is_admin: false, role: "user", avatar: null });
    const p = auth.checkAuth();
    session.fermer("deconnexion");
    m.appels[0]?.repondre(json(MOI_A));
    await p;
    expect(refs.user.value).toBeNull();
    expect(session.etat.statut).toBe("deconnecte");
  });

  it("payload invalide : état inchangé", async () => {
    const { auth, refs, session } = monter(
      reponses({ "/api/me-lite": () => json({ logged_in: "peut-être" }) }),
    );
    await auth.checkAuth();
    expect(refs.user.value).toBeNull();
    expect(session.etat.statut).toBe("inconnu");
  });
});

describe("session en attente (carte de connexion)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const cas: [string, Record<string, () => Response>][] = [
    ["connecté", { "/api/me-lite": () => json(MOI_A) }],
    ["déconnecté", { "/api/me-lite": () => json({ logged_in: false }) }],
    [
      "mot de passe à changer",
      { "/api/me-lite": () => json({ logged_in: false, must_change_password: true, id: 1, username: "a" }) },
    ],
    ["réseau coupé", {}],
    ["réponse illisible", { "/api/me-lite": () => json({ logged_in: "peut-être" }) }],
  ];

  it.each(cas)("%s : l'attente tombe dès la réponse, sans minuterie restante", async (_nom, table) => {
    vi.useFakeTimers();
    const { auth } = monter(reponses(table));
    expect(auth.sessionEnAttente.value).toBe(true);
    await auth.checkAuth();
    expect(auth.sessionEnAttente.value).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("serveur muet : la carte finit par paraître, et la réponse tardive la retire si la session est valide", async () => {
    vi.useFakeTimers();
    const m = fetchManuel();
    const { auth, refs } = monter(m.fetch);
    const p = auth.checkAuth();
    await vi.advanceTimersByTimeAsync(DELAI_SESSION_MS - 1);
    expect(auth.sessionEnAttente.value).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(auth.sessionEnAttente.value).toBe(false);
    expect(refs.user.value).toBeNull();
    m.appels[0]?.repondre(json(MOI_A));
    await p;
    expect(refs.user.value?.id).toBe(1);
  });

  it("après la première réponse, une relecture ne remet pas la session en attente (expiration, déconnexion)", async () => {
    const { auth } = monter(reponses({ "/api/me-lite": () => json(MOI_A) }));
    await auth.checkAuth();
    const relecture = auth.checkAuth();
    expect(auth.sessionEnAttente.value).toBe(false);
    await relecture;
  });
});

describe("démarrage : configuration publique et session ensemble", () => {
  const CONFIG = { login_page: { title: "Mon assistant" } };

  it("les deux requêtes partent ensemble ; la configuration est posée avant le compte, quel que soit l'ordre des réponses", async () => {
    for (const configEnPremier of [true, false]) {
      const m = fetchManuel();
      const { auth, refs } = monter(m.fetch);
      const titreAuMoment: unknown[] = [];
      watch(refs.user, () => titreAuMoment.push((auth.loginConfig.value as { title?: string }).title), {
        flush: "sync",
      });
      const p = auth.checkAuth(auth.loadPublicConfig());
      expect(m.appels.map((a) => a.url).sort()).toEqual(["/api/me-lite", "/api/public-config"]);
      const config = m.appels.find((a) => a.url === "/api/public-config")!;
      const moi = m.appels.find((a) => a.url === "/api/me-lite")!;
      if (configEnPremier) config.repondre(json(CONFIG));
      moi.repondre(json(MOI_A));
      if (!configEnPremier) {
        await new Promise((r) => setTimeout(r, 0));
        expect(refs.user.value).toBeNull();
        expect(auth.sessionEnAttente.value).toBe(true);
        config.repondre(json(CONFIG));
      }
      await p;
      expect(refs.user.value?.id).toBe(1);
      expect(titreAuMoment).toEqual(["Mon assistant"]);
    }
  });

  it("configuration en échec : la session est appliquée quand même", async () => {
    const m = fetchManuel();
    const { auth, refs } = monter(m.fetch);
    const p = auth.checkAuth(auth.loadPublicConfig());
    m.appels.find((a) => a.url === "/api/public-config")!.echouer(new TypeError("Failed to fetch"));
    m.appels.find((a) => a.url === "/api/me-lite")!.repondre(json(MOI_A));
    await p;
    expect(refs.user.value?.id).toBe(1);
  });

  it("les réglages et l'arbre de la sandbox partent sans attendre la liste des conversations", async () => {
    let finListe: () => void = () => {};
    const liste = new Promise<void>((r) => {
      finListe = r;
    });
    const x = monter(reponses({ "/api/me-lite": () => json(MOI_A) }));
    (x.ctx.loadChatsList as ReturnType<typeof vi.fn>).mockReturnValue(liste);
    const p = x.auth.checkAuth();
    await vi.waitFor(() => expect(x.ctx.loadSettingsData).toHaveBeenCalled());
    expect(x.ctx.loadSandboxFiles).toHaveBeenCalled();
    let fini = false;
    void p.then(() => (fini = true));
    await new Promise((r) => setTimeout(r, 0));
    expect(fini).toBe(false);
    finListe();
    await p;
    expect(fini).toBe(true);
  });

  it("session changée pendant l'attente de la configuration : le compte n'est pas posé", async () => {
    const m = fetchManuel();
    const { auth, refs, session } = monter(m.fetch);
    const p = auth.checkAuth(auth.loadPublicConfig());
    m.appels.find((a) => a.url === "/api/me-lite")!.repondre(json(MOI_A));
    await Promise.resolve();
    session.motDePasseAChanger();
    m.appels.find((a) => a.url === "/api/public-config")!.repondre(json(CONFIG));
    await p;
    expect(refs.user.value).toBeNull();
  });
});

describe("login", () => {
  const essai = async (rep: () => Response) => {
    const x = monter(reponses({ "/api/login-lite": rep, "/api/me-lite": () => json(MOI_A) }));
    x.auth.loginForm.value = { username: "alice", password: "pw" };
    await x.auth.login();
    return x;
  };

  it("succès : session ouverte, Bienvenue", async () => {
    const { refs, toasts } = await essai(() =>
      json({ ok: true, is_admin: false, must_change_password: false }),
    );
    expect(refs.user.value?.username).toBe("alice");
    expect(toasts).toContain("Bienvenue");
  });

  it("succès : le mot de passe saisi ne reste pas dans l'état, le nom si", async () => {
    const { auth } = await essai(() => json({ ok: true, is_admin: false, must_change_password: false }));
    expect(auth.loginForm.value).toEqual({ username: "alice", password: "" });
  });

  it("échec : le mot de passe reste saisi pour corriger", async () => {
    const { auth } = await essai(() => json({ detail: "Identifiants invalides" }, 401));
    expect(auth.loginForm.value.password).toBe("pw");
  });

  it("401 et 403 : identifiants refusés, sans expiration", async () => {
    for (const s of [401, 403]) {
      const { auth, session } = await essai(() => json({ detail: "Identifiants invalides" }, s));
      expect(auth.loginError.value).toBe("Identifiant ou mot de passe incorrect.");
      expect(session.etat.statut).toBe("inconnu");
    }
  });

  it("429, 500 et réseau : messages distincts", async () => {
    expect((await essai(() => json({ detail: "x" }, 429))).auth.loginError.value).toMatch(
      /^Trop de tentatives/,
    );
    const failure = (await essai(() => texte("Internal Server Error", 500))).auth.loginError.value;
    expect(failure).toMatch(/^Service momentanément indisponible\..*demandez à votre administrateur/);
    expect(failure).not.toMatch(/500/);
    const r = monter(() => Promise.reject(new TypeError("Failed to fetch")));
    await r.auth.login();
    expect(r.auth.loginError.value).toMatch(/^Serveur injoignable/);
    expect(r.auth.isLoading.value).toBe(false);
  });

  it("mot de passe imposé changé : la saisie est effacée", async () => {
    const x = monter(
      reponses({
        "/api/login-lite": () => json({ ok: true, is_admin: false, must_change_password: true }),
        "/api/users/change-password": () => json({ ok: true }),
        "/api/me-lite": () => json(MOI_A),
      }),
    );
    x.auth.loginForm.value = { username: "alice", password: "pw" };
    await x.auth.login();
    x.auth.newPasswordForce.value = "Nouveau-mot-1";
    await x.auth.submitForcePasswordChange();
    expect(x.auth.mustChangePassword.value).toBe(false);
    expect(x.auth.newPasswordForce.value).toBe("");
  });

  it("must_change_password à la connexion", async () => {
    const { auth, session } = await essai(() =>
      json({ ok: true, is_admin: false, must_change_password: true }),
    );
    expect(auth.mustChangePassword.value).toBe(true);
    expect(session.etat.statut).toBe("mot_de_passe_a_changer");
  });
});

describe("logout", () => {
  it("volontaire : session fermée en « deconnexion », génération arrêtée (explicit = true), état purgé", async () => {
    const { auth, refs, session, resetChat, toasts } = monter(
      reponses({ "/api/me-lite": () => json(MOI_A), "/api/logout-lite": () => json({ ok: true }) }),
    );
    await auth.checkAuth();
    await auth.logout();
    expect(session.etat).toMatchObject({ statut: "deconnecte", raison: "deconnexion" });
    expect(refs.user.value).toBeNull();
    expect(refs.messages.value).toEqual([]);
    expect(refs.isStreaming.value).toBe(false);
    expect(resetChat).toHaveBeenCalledWith(true);
    expect(toasts).toContain("Déconnecté");
  });

  it("serveur injoignable : rien n'est purgé ni rejoué", async () => {
    let n = 0;
    const { auth, refs, session } = monter((u) => {
      if (u === "/api/me-lite") return Promise.resolve(json(MOI_A));
      if (u === "/api/logout-lite") n += 1;
      return Promise.reject(new TypeError("Failed to fetch"));
    });
    await auth.checkAuth();
    await auth.logout();
    expect(n).toBe(1);
    expect(session.etat.statut).toBe("connecte");
    expect(refs.user.value).not.toBeNull();
  });
});

describe("configuration publique : logo de l'application", () => {
  const charger = async (app_logo_url: unknown) => {
    const { auth, ctx } = monter(
      reponses({
        "/api/public-config": () => json({ app_info: { name: "Elpis" }, app_logo_url }),
      }),
    );
    const appInfo = ref<unknown>({});
    Object.assign(ctx, { appInfo });
    await auth.loadPublicConfig();
    return (appInfo.value as { logoUrl?: string }).logoUrl;
  };

  it("adresse à empreinte du core reprise telle quelle, toute autre forme donne le logo d'Elpis", async () => {
    expect(await charger("/api/app-logo?v=0123456789abcdef")).toBe("/api/app-logo?v=0123456789abcdef");
    expect(await charger("static/elpis-256.png")).toBe("static/elpis-256.png");
    for (const autre of [
      undefined,
      3,
      "javascript:alert(1)",
      "https://ailleurs/logo.png",
      "/api/app-logo?v=x",
    ])
      expect(await charger(autre), String(autre)).toBe("static/elpis-256.png");
  });
});

describe("password_managed", () => {
  it("est relayé sur le compte quand le serveur le rend, faux sinon", async () => {
    const a = monter(reponses({ "/api/me-lite": () => json({ ...MOI_A, password_managed: true }) }));
    await a.auth.checkAuth();
    expect(a.refs.user.value?.password_managed).toBe(true);
    const b = monter(reponses({ "/api/me-lite": () => json(MOI_A) }));
    await b.auth.checkAuth();
    expect(b.refs.user.value?.password_managed).toBe(false);
  });
});

describe("changement de mot de passe imposé : échecs", () => {
  const demander = async (rep: () => Response | Promise<Response>) => {
    const x = monter(
      reponses({
        "/api/login-lite": () => json({ ok: true, is_admin: false, must_change_password: true }),
        "/api/users/change-password": rep as () => Response,
      }),
    );
    x.auth.loginForm.value = { username: "alice", password: "pw" };
    await x.auth.login();
    x.toasts.length = 0;
    x.auth.newPasswordForce.value = "Nouveau-mot-1";
    await x.auth.submitForcePasswordChange();
    return x;
  };

  it("refus 400 : le détail du serveur, la carte reste", async () => {
    const x = await demander(() => json({ detail: "Mot de passe trop court" }, 400));
    expect(x.toasts).toEqual(["Mot de passe trop court"]);
    expect(x.auth.mustChangePassword.value).toBe(true);
    expect(x.auth.isLoading.value).toBe(false);
  });

  it("erreur serveur : message pour l'administrateur, sans détail technique", async () => {
    const x = await demander(() => texte("boom", 500));
    expect(x.toasts).toHaveLength(1);
    expect(x.toasts[0]).toContain("demandez à votre administrateur");
    expect(x.auth.mustChangePassword.value).toBe(true);
  });

  it("réseau coupé : un seul message simple", async () => {
    const x = monter(() => Promise.reject(new TypeError("down")));
    x.session.motDePasseAChanger();
    x.auth.mustChangePassword.value = true;
    x.auth.newPasswordForce.value = "Nouveau-mot-1";
    await x.auth.submitForcePasswordChange();
    expect(x.toasts).toEqual(["Erreur réseau"]);
  });

  it("401 : la carte de changement cède la place à la connexion, avec un message", async () => {
    const x = await demander(() => json({ detail: "Not authenticated" }, 401));
    expect(x.toasts).toEqual(["Session expirée — reconnectez-vous."]);
    expect(x.auth.mustChangePassword.value).toBe(false);
    expect(x.auth.newPasswordForce.value).toBe("");
    expect(x.session.etat).toMatchObject({ statut: "deconnecte", raison: "expiration" });
  });
});

describe("comptes (console)", () => {
  it("création : succès puis liste rechargée", async () => {
    const x = monter(reponses({ "/api/admin/users/new": () => json({ ok: true }) }));
    const loadUsers = vi.fn();
    Object.assign(x.ctx, { loadUsers });
    x.auth.newUserForm.value = { username: "bob", password: "pw", role: "user" };
    x.auth.showNewUserModal.value = true;
    await x.auth.createUserAdmin();
    expect(x.toasts).toEqual(["Utilisateur créé !"]);
    expect(x.auth.showNewUserModal.value).toBe(false);
    expect(loadUsers).toHaveBeenCalled();
  });

  it("création refusée : détail du serveur, fenêtre ouverte ; 401 : aucun message de plus", async () => {
    const a = monter(reponses({ "/api/admin/users/new": () => json({ detail: "Nom déjà pris" }, 409) }));
    a.auth.newUserForm.value = { username: "bob", password: "pw", role: "user" };
    a.auth.showNewUserModal.value = true;
    await a.auth.createUserAdmin();
    expect(a.toasts).toEqual(["Nom déjà pris"]);
    expect(a.auth.showNewUserModal.value).toBe(true);
    const b = monter(reponses({ "/api/admin/users/new": () => json({ detail: "x" }, 401) }));
    b.session.ouvrir({ id: 1, username: "alice", is_admin: true, role: "admin", avatar: null });
    b.auth.newUserForm.value = { username: "bob", password: "pw", role: "user" };
    await b.auth.createUserAdmin();
    expect(b.toasts).toEqual([
      "Session expirée — reconnectez-vous. Les modifications non enregistrées seront perdues.",
    ]);
  });

  it("changement de rôle : succès, refus, panne serveur ; la liste est relue dans tous les cas", async () => {
    const cas: [Response, string][] = [
      [json({ ok: true }), "Rôle mis à jour"],
      [json({ detail: "Dernier administrateur" }, 400), "Dernier administrateur"],
      [texte("boom", 500), "Le rôle n'a pas pu être changé : réessayez ou demandez à votre administrateur."],
    ];
    for (const [rep, attendu] of cas) {
      const x = monter(() => Promise.resolve(rep.clone()));
      const loadUsers = vi.fn();
      Object.assign(x.ctx, { loadUsers });
      await x.auth.changeUserRole(3, "admin");
      expect(x.toasts).toEqual([attendu]);
      expect(loadUsers).toHaveBeenCalled();
    }
  });
});
