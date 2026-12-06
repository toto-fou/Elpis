// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/echecs-client.test.ts — console : ce qu'une panne, un refus ou une fin de session montre sur chaque écran, avec le client typé. */
import { DEFAUTS_REGLAGES_AGENTS } from "@elpis/contracts";
import * as Vue from "vue";
import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";

import { setupAdmin } from "../../src/features/admin/console";
import { texteEchec } from "../../src/features/admin/echec";
import { erreurServeur } from "../../src/features/admin/identite";
import type { CtxAdmin, RefsAdmin } from "../../src/features/admin/types";
import { abandon, clientSurFetch, faireClient, json, sessionDeTest, texte } from "../aides";

type Routes = Parameters<typeof faireClient>[0];

function monter(reponses: Routes) {
  const toasts: { message: string; type?: string }[] = [];
  const refs: RefsAdmin = {
    user: ref({ id: 1, username: "root", role: "admin", is_admin: 1 }),
    isAdminView: ref(true),
  };
  const ctx: CtxAdmin = {
    showToast: (message, type) => void toasts.push({ message, type }),
    openConfirm: () => Promise.resolve(true),
    openChoice: () => Promise.resolve("save"),
    nextTick: () => Vue.nextTick(),
    loadPublicConfig: () => undefined,
    systemAlert: ref(""),
  };
  const { http, appels, session } = faireClient(reponses, sessionDeTest());
  return { A: setupAdmin(Vue, refs, ctx, http), toasts, appels, session };
}

const erreurs = (t: { message: string; type?: string }[]): string[] =>
  t.filter((x) => x.type === "error").map((x) => x.message);
const RESEAU = new TypeError("Failed to fetch");
const ADMIN = "demandez à votre administrateur";

describe("Sous-agents : enregistrement", () => {
  const POST = "POST /api/admin/agents";
  it.each([
    ["réseau coupé", RESEAU, "Sauvegarde impossible : serveur injoignable. Réessayez."],
    [
      "refus avec détail",
      json({ detail: "plafond trop haut" }, 400),
      "Sauvegarde refusée : plafond trop haut",
    ],
    ["panne serveur", json({ detail: "x" }, 500), "Sauvegarde impossible : " + ADMIN + "."],
    [
      "réponse illisible",
      texte("pas du JSON", 200),
      "Sauvegarde non confirmée : vérifiez les réglages ou " + ADMIN + ".",
    ],
  ])("%s", async (_nom, reponse, attendu) => {
    const { A, toasts } = monter({ [POST]: reponse as never });
    expect(await A.saveAgentsConfig()).toBe(false);
    expect(erreurs(toasts)).toEqual([attendu]);
  });

  it("une session finie ne montre rien de plus", async () => {
    const { A, toasts } = monter({ [POST]: json({ detail: "x" }, 401) });
    expect(await A.saveAgentsConfig()).toBe(false);
    expect(toasts).toEqual([]);
  });

  it("une réponse complète est adoptée", async () => {
    const { A, toasts } = monter({ [POST]: json({ ok: true, config: DEFAUTS_REGLAGES_AGENTS }) });
    expect(await A.saveAgentsConfig()).toBe(true);
    expect(toasts).toEqual([]);
  });
});

describe("Comptes", () => {
  const compte = { id: 7, username: "bob", identity: null, group_ids: [] } as never;
  it("suppression sans réponse : la liste est à vérifier, rien de technique", async () => {
    const { A, toasts } = monter({ "DELETE /api/admin/users/7": RESEAU });
    await A.deleteUser(compte);
    expect(erreurs(toasts)).toEqual(["Suppression non confirmée : vérifiez la liste des utilisateurs."]);
  });

  it("suppression refusée : le détail du serveur", async () => {
    const { A, toasts } = monter({
      "DELETE /api/admin/users/7": json({ detail: "dernier administrateur" }, 400),
    });
    await A.deleteUser(compte);
    expect(erreurs(toasts)).toEqual(["dernier administrateur"]);
  });

  it("quota refusé : le détail ; panne : non confirmé", async () => {
    const refus = monter({
      "POST /api/admin/users/7/sandbox-quota": json({ detail: "quota hors limites" }, 400),
    });
    await refus.A.setUserSandboxQuota(compte, 5);
    expect(erreurs(refus.toasts)).toEqual(["quota hors limites"]);
    const panne = monter({ "POST /api/admin/users/7/sandbox-quota": json({}, 502) });
    await panne.A.setUserSandboxQuota(compte, 5);
    expect(erreurs(panne.toasts)).toEqual(["Opération non confirmée : vérifiez la liste ou " + ADMIN + "."]);
  });

  it("réinitialisation : détail du serveur, jamais « Erreur » seul", async () => {
    const { A, toasts } = monter({
      "POST /api/admin/reset-password": json({ detail: "mot de passe trop court" }, 400),
    });
    A.openResetModal({ id: 7, username: "bob", has_local_password: true } as never);
    A.newPasswordInput.value = "x";
    await A.confirmReset();
    expect(erreurs(toasts)).toEqual(["mot de passe trop court"]);
  });

  it("révocation d'accès : fin de session muette", async () => {
    const { A, toasts } = monter({ "POST /api/admin/users/7/access/revoke": json({}, 401) });
    await A.revokeUserAccess(compte);
    expect(toasts).toEqual([]);
  });
});

describe("Sécurité", () => {
  it("révocation globale en panne : non confirmée, pas « HTTP »", async () => {
    const { A, toasts } = monter({ "POST /api/admin/security/sessions/revoke-all": json({}, 500) });
    A.configForm.value = null;
    await A.revokeAllSessions();
    expect(erreurs(toasts)).toEqual(["Révocation non confirmée : vérifiez les sessions ou " + ADMIN + "."]);
  });

  it("bascule HTTPS : 409 reprend le détail de Caddy", async () => {
    const { A, toasts } = monter({
      "GET /api/admin/security/https": json({}, 500),
      "POST /api/admin/security/https": json({ detail: "Caddy absent" }, 409),
    });
    A.httpsStatus.value = { enabled: false, listen: "all" } as never;
    await A.toggleHttps();
    expect(erreurs(toasts)[0]).toBe("Caddy absent");
  });
});

describe("Prompts, sandbox, modèles, sauvegarde distante", () => {
  it("prompt : refus avec détail, panne non confirmée", async () => {
    const refus = monter({ "PUT /api/admin/system-prompts/base": json({ detail: "trop long" }, 400) });
    refus.A.promptsSelected.value = "base";
    refus.A.promptsEditorDirty.value = true;
    expect(await refus.A.savePrompt()).toBe(false);
    expect(erreurs(refus.toasts)).toEqual(["trop long"]);
    const panne = monter({ "PUT /api/admin/system-prompts/base": json({}, 500) });
    panne.A.promptsSelected.value = "base";
    panne.A.promptsEditorDirty.value = true;
    await panne.A.savePrompt();
    expect(erreurs(panne.toasts)).toEqual([
      "Enregistrement non confirmé : relisez le prompt ou " + ADMIN + ".",
    ]);
  });

  it("conteneur : le message d'échec ne cite plus le corps de la réponse", async () => {
    const { A, toasts } = monter({
      "POST /api/admin/sandbox/containers/7/stop": texte("Traceback (most recent call last)…", 500),
    });
    await A.adminStopUserSandbox(7);
    expect(erreurs(toasts)).toEqual(["Échec : " + ADMIN + "."]);
  });

  it("sonde des capacités : panne dite à l'administrateur", async () => {
    const { A, toasts } = monter({ "POST /api/admin/llm-capabilities/probe": json({}, 500) });
    await A.probeLlmCapabilities();
    expect(erreurs(toasts)).toEqual(["La détection des capacités a échoué : " + ADMIN + "."]);
  });

  it("test de la sauvegarde distante : plus de « Erreur serveur »", async () => {
    const { A, toasts } = monter({ "POST /api/admin/backup/remote/test": json({}, 500) });
    A.remoteBackup.value = { connector: "rsync" } as never;
    await A.testRemoteBackup();
    expect(erreurs(toasts)).toContain("Échec : " + ADMIN + ".");
  });

  it("lecture interrompue (requête abandonnée) : rien n'est affiché", async () => {
    const { A, toasts } = monter({ "GET /api/admin/security/https": abandon() });
    await A.loadHttpsStatus();
    expect(toasts).toEqual([]);
  });
});

describe("session end: the guard's notice only", () => {
  const EXPIRED = json({ detail: "not logged in" }, 401);

  it("screen texts give nothing for an expiry, a stale answer or an abort", () => {
    for (const r of [
      { type: "expiration", statut: 401 },
      { type: "perime" },
      { type: "annulation" },
    ] as const) {
      expect(texteEchec(r)).toBeNull();
      expect(erreurServeur(r)).toBeNull();
    }
  });

  it("database: saving, migrating or going back to SQLite toasts nothing after a 401", async () => {
    const { A, toasts } = monter({
      "POST /api/admin/database/save": EXPIRED,
      "POST /api/admin/database/migrate": EXPIRED,
      "POST /api/admin/database/sqlite": EXPIRED,
    });
    await A.saveDatabase();
    await A.migrateDatabase();
    await A.revertDatabaseToSqlite();
    expect(toasts).toEqual([]);
  });

  it("remote backup: testing or sending toasts no « Session expirée » after a 401", async () => {
    const { A, toasts } = monter({
      "/api/admin/backup/remote": EXPIRED,
      "/api/admin/backup/remote/test": EXPIRED,
    });
    A.remoteBackup.value = { connector: "rsync" } as never;
    await A.testRemoteBackup();
    const { A: B, toasts: other } = monter({
      "/api/admin/backup/remote": EXPIRED,
      "/api/admin/backup/remote/send": EXPIRED,
    });
    await B.sendRemoteBackup();
    expect(erreurs(toasts)).toEqual([]);
    expect(erreurs(other)).toEqual([]);
  });

  it("the database job poll stops when the session ends", async () => {
    vi.useFakeTimers();
    try {
      const { A, appels, session } = monter({
        "POST /api/admin/database/sqlite": json({ ok: true }),
        "/api/admin/database/job": json({ state: "running", step: "copie" }),
      });
      await A.revertDatabaseToSqlite();
      const polls = (): number => appels.filter((a) => a.url === "/api/admin/database/job").length;
      await vi.advanceTimersByTimeAsync(1600);
      expect(polls()).toBe(1);
      session.fermer("deconnexion");
      await vi.advanceTimersByTimeAsync(10_000);
      expect(polls()).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("réponses incomplètes (esprit de admin-degrade-verify)", () => {
  it("chaque chargeur survit à `{}` sans lever d'erreur", async () => {
    const toasts: string[] = [];
    const refs: RefsAdmin = {
      user: ref({ id: 1, username: "root", role: "admin", is_admin: 1 }),
      isAdminView: ref(true),
    };
    const ctx: CtxAdmin = {
      showToast: (m) => void toasts.push(m),
      openConfirm: () => Promise.resolve(true),
      openChoice: () => Promise.resolve("save"),
      nextTick: () => Vue.nextTick(),
      loadPublicConfig: () => undefined,
      systemAlert: ref(""),
    };
    const A = setupAdmin(
      Vue,
      refs,
      ctx,
      clientSurFetch(async () => json({})),
    );
    const chargeurs = [
      () => A.loadOverview(),
      () => A.loadRestartStatus(),
      () => A.loadAdminStats(),
      () => A.loadRecentLogs(),
      () => A.loadSecurityOverview(),
      () => A.loadHttpsStatus(),
      () => A.loadUsers(),
      () => A.loadGroups(),
      () => A.loadAdmLlmAccessOptions(true),
      () => A.loadAuditStatus(),
      () => A.loadExecConfig(),
      () => A.loadSystemPrompts(),
      () => A.loadAdminLlmConnectors(),
      () => A.loadRemoteBackup(),
      () => A.loadRapportMoteur(),
      () => A.loadLlmScheduling(),
      () => A.loadCompressionCfg(),
      () => A.loadAgentsConfig(),
      () => A.loadAdminConfig("main"),
      () => A.loadAdminConfig("main"),
      () => A.loadAxSites(),
      () => A.loadImageAdmin(),
      () => A.loadDatabase(),
      () => A.loadEnterpriseAuth(),
    ];
    for (const charger of chargeurs) await charger();
    expect(chargeurs.length).toBeGreaterThan(20);
  });
});

describe("Images: model list", () => {
  const POST = "POST /api/admin/image/models";
  const list = async (answer: Response | Error) => {
    const { A } = monter({ [POST]: answer as never });
    A.configForm.value = { image: { provider: "sdcpp", url: "http://images.lan:7860" } } as never;
    await A.loadImageModels();
    return A.imageModels.value;
  };

  it("a server failure refers to the administrator, the server's text is not shown", async () => {
    expect(await list(json({ detail: "Traceback (most recent call last)" }, 500))).toEqual({
      state: "err",
      models: [],
      error: "Liste indisponible : " + ADMIN + ".",
    });
  });

  it("a lost network says so; a session end leaves the list idle; the engine's own error is kept", async () => {
    expect((await list(RESEAU)).error).toBe("Erreur réseau");
    expect(await list(json({ detail: "x" }, 401))).toEqual({ state: "idle", models: [], error: "" });
    expect((await list(json({ ok: false, error: "moteur injoignable" }))).error).toBe("moteur injoignable");
  });
});
