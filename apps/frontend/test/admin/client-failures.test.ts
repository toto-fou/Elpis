// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/client-failures.test.ts — console : ce qu'une panne, un refus ou une fin de session montre sur chaque écran, avec le client typé. */
import { DEFAUTS_REGLAGES_AGENTS } from "@elpis/contracts";
import * as Vue from "vue";
import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";

import { setupAdmin } from "../../src/features/admin/console";
import { failureText } from "../../src/features/admin/failure";
import { serverError } from "../../src/features/admin/identity";
import type { CtxAdmin, RefsAdmin } from "../../src/features/admin/types";
import { abandon, clientSurFetch, faireClient, json, sessionDeTest, texte } from "../aides";

type Routes = Parameters<typeof faireClient>[0];

function mount(responses: Routes) {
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
  const { http, appels, session } = faireClient(responses, sessionDeTest());
  return { A: setupAdmin(Vue, refs, ctx, http), toasts, appels, session };
}

const errors = (t: { message: string; type?: string }[]): string[] =>
  t.filter((x) => x.type === "error").map((x) => x.message);
const NETWORK = new TypeError("Failed to fetch");
const ADMIN = "demandez à votre administrateur";

describe("Sous-agents : enregistrement", () => {
  const POST = "POST /api/admin/agents";
  it.each([
    ["réseau coupé", NETWORK, "Sauvegarde impossible : serveur injoignable. Réessayez."],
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
  ])("%s", async (_name, response, expected) => {
    const { A, toasts } = mount({ [POST]: response as never });
    expect(await A.saveAgentsConfig()).toBe(false);
    expect(errors(toasts)).toEqual([expected]);
  });

  it("une session finie ne montre rien de plus", async () => {
    const { A, toasts } = mount({ [POST]: json({ detail: "x" }, 401) });
    expect(await A.saveAgentsConfig()).toBe(false);
    expect(toasts).toEqual([]);
  });

  it("une réponse complète est adoptée", async () => {
    const { A, toasts } = mount({ [POST]: json({ ok: true, config: DEFAUTS_REGLAGES_AGENTS }) });
    expect(await A.saveAgentsConfig()).toBe(true);
    expect(toasts).toEqual([]);
  });
});

describe("Comptes", () => {
  const account = { id: 7, username: "bob", identity: null, group_ids: [] } as never;
  it("suppression sans réponse : la liste est à vérifier, rien de technique", async () => {
    const { A, toasts } = mount({ "DELETE /api/admin/users/7": NETWORK });
    await A.deleteUser(account);
    expect(errors(toasts)).toEqual(["Suppression non confirmée : vérifiez la liste des utilisateurs."]);
  });

  it("suppression refusée : le détail du serveur", async () => {
    const { A, toasts } = mount({
      "DELETE /api/admin/users/7": json({ detail: "dernier administrateur" }, 400),
    });
    await A.deleteUser(account);
    expect(errors(toasts)).toEqual(["dernier administrateur"]);
  });

  it("quota refusé : le détail ; panne : non confirmé", async () => {
    const refusal = mount({
      "POST /api/admin/users/7/sandbox-quota": json({ detail: "quota hors limites" }, 400),
    });
    await refusal.A.setUserSandboxQuota(account, 5);
    expect(errors(refusal.toasts)).toEqual(["quota hors limites"]);
    const outage = mount({ "POST /api/admin/users/7/sandbox-quota": json({}, 502) });
    await outage.A.setUserSandboxQuota(account, 5);
    expect(errors(outage.toasts)).toEqual(["Opération non confirmée : vérifiez la liste ou " + ADMIN + "."]);
  });

  it("réinitialisation : détail du serveur, jamais « Erreur » seul", async () => {
    const { A, toasts } = mount({
      "POST /api/admin/reset-password": json({ detail: "mot de passe trop court" }, 400),
    });
    A.openResetModal({ id: 7, username: "bob", has_local_password: true } as never);
    A.newPasswordInput.value = "x";
    await A.confirmReset();
    expect(errors(toasts)).toEqual(["mot de passe trop court"]);
  });

  it("révocation d'accès : fin de session muette", async () => {
    const { A, toasts } = mount({ "POST /api/admin/users/7/access/revoke": json({}, 401) });
    await A.revokeUserAccess(account);
    expect(toasts).toEqual([]);
  });
});

describe("Sécurité", () => {
  it("révocation globale en panne : non confirmée, pas « HTTP »", async () => {
    const { A, toasts } = mount({ "POST /api/admin/security/sessions/revoke-all": json({}, 500) });
    A.configForm.value = null;
    await A.revokeAllSessions();
    expect(errors(toasts)).toEqual(["Révocation non confirmée : vérifiez les sessions ou " + ADMIN + "."]);
  });

  it("bascule HTTPS : 409 reprend le détail de Caddy", async () => {
    const { A, toasts } = mount({
      "GET /api/admin/security/https": json({}, 500),
      "POST /api/admin/security/https": json({ detail: "Caddy absent" }, 409),
    });
    A.httpsStatus.value = { enabled: false, listen: "all" } as never;
    await A.toggleHttps();
    expect(errors(toasts)[0]).toBe("Caddy absent");
  });
});

describe("Prompts, sandbox, modèles, sauvegarde distante", () => {
  it("prompt : refus avec détail, panne non confirmée", async () => {
    const refusal = mount({ "PUT /api/admin/system-prompts/base": json({ detail: "trop long" }, 400) });
    refusal.A.promptsSelected.value = "base";
    refusal.A.promptsEditorDirty.value = true;
    expect(await refusal.A.savePrompt()).toBe(false);
    expect(errors(refusal.toasts)).toEqual(["trop long"]);
    const outage = mount({ "PUT /api/admin/system-prompts/base": json({}, 500) });
    outage.A.promptsSelected.value = "base";
    outage.A.promptsEditorDirty.value = true;
    await outage.A.savePrompt();
    expect(errors(outage.toasts)).toEqual([
      "Enregistrement non confirmé : relisez le prompt ou " + ADMIN + ".",
    ]);
  });

  it("conteneur : le message d'échec ne cite plus le corps de la réponse", async () => {
    const { A, toasts } = mount({
      "POST /api/admin/sandbox/containers/7/stop": texte("Traceback (most recent call last)…", 500),
    });
    await A.adminStopUserSandbox(7);
    expect(errors(toasts)).toEqual(["Échec : " + ADMIN + "."]);
  });

  it("test de la sauvegarde distante : plus de « Erreur serveur »", async () => {
    const { A, toasts } = mount({ "POST /api/admin/backup/remote/test": json({}, 500) });
    A.remoteBackup.value = { connector: "rsync" } as never;
    await A.testRemoteBackup();
    expect(errors(toasts)).toContain("Échec : " + ADMIN + ".");
  });

  it("lecture interrompue (requête abandonnée) : rien n'est affiché", async () => {
    const { A, toasts } = mount({ "GET /api/admin/security/https": abandon() });
    await A.loadHttpsStatus();
    expect(toasts).toEqual([]);
  });
});

describe("session end: the guard's notice only", () => {
  const EXPIRED = json({ detail: "not logged in" }, 401);

  it("screen texts give nothing for an expiry, a stale answer or an abort", () => {
    for (const r of [{ type: "expired", status: 401 }, { type: "stale" }, { type: "aborted" }] as const) {
      expect(failureText(r)).toBeNull();
      expect(serverError(r)).toBeNull();
    }
  });

  it("database: saving, migrating or going back to SQLite toasts nothing after a 401", async () => {
    const { A, toasts } = mount({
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
    const { A, toasts } = mount({
      "/api/admin/backup/remote": EXPIRED,
      "/api/admin/backup/remote/test": EXPIRED,
    });
    A.remoteBackup.value = { connector: "rsync" } as never;
    await A.testRemoteBackup();
    const { A: B, toasts: other } = mount({
      "/api/admin/backup/remote": EXPIRED,
      "/api/admin/backup/remote/send": EXPIRED,
    });
    await B.sendRemoteBackup();
    expect(errors(toasts)).toEqual([]);
    expect(errors(other)).toEqual([]);
  });

  it("the database job poll stops when the session ends", async () => {
    vi.useFakeTimers();
    try {
      const { A, appels, session } = mount({
        "POST /api/admin/database/sqlite": json({ ok: true }),
        "/api/admin/database/job": json({ state: "running", step: "copie" }),
      });
      await A.revertDatabaseToSqlite();
      const polls = (): number => appels.filter((a) => a.url === "/api/admin/database/job").length;
      await vi.advanceTimersByTimeAsync(1600);
      expect(polls()).toBe(1);
      session.end("logout");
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
    const loaders = [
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
      () => A.loadEngineReport(),
      () => A.loadCompressionCfg(),
      () => A.loadAgentsConfig(),
      () => A.loadAdminConfig("main"),
      () => A.loadAdminConfig("main"),
      () => A.loadAxSites(),
      () => A.loadImageAdmin(),
      () => A.loadDatabase(),
      () => A.loadEnterpriseAuth(),
    ];
    for (const load of loaders) await load();
    expect(loaders.length).toBeGreaterThan(20);
  });
});

describe("Images: model list", () => {
  const POST = "POST /api/admin/image/models";
  const list = async (answer: Response | Error) => {
    const { A } = mount({ [POST]: answer as never });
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
    expect((await list(NETWORK)).error).toBe("Erreur réseau");
    expect(await list(json({ detail: "x" }, 401))).toEqual({ state: "idle", models: [], error: "" });
    expect((await list(json({ ok: false, error: "moteur injoignable" }))).error).toBe("moteur injoignable");
  });
});
