// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/console.test.ts — surface plate de `setupAdmin` : toutes les clés de l'ancien `setupAdmin`, liens entre familles renseignés, navigation par lien profond, enregistrement par page. */
import type { CompteConsole } from "@elpis/contracts";
import * as Vue from "vue";
import { ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { EventSourceLike } from "../../src/features/auth/system-sse";
import { SessionManager } from "../../src/features/auth/session";
import { setupAdmin } from "../../src/features/admin/console";
import type { PaletteResult } from "../../src/features/admin/palette";
import { MANUAL_RESTART } from "../../src/features/admin/security";
import type { CtxAdmin, RefsAdmin } from "../../src/features/admin/types";
import { changeLanguage, t as translate } from "../../src/platform/i18n";
import { HttpClient } from "../../src/platform/http/client";
import { json } from "../aides";

const CLES_ANCIENNE_SURFACE = [
  "admLlmConnectors",
  "admLlmPresets",
  "admLlmAllProviders",
  "admLlmCloudTypes",
  "admLlmAllowed",
  "admLlmForm",
  "admLlmBusy",
  "admLlmTest",
  "admLlmLabel",
  "loadAdminLlmConnectors",
  "newAdmLlmConnector",
  "editAdmLlmConnector",
  "saveAdmLlmConnector",
  "deleteAdmLlmConnector",
  "testAdmLlmConnector",
  "toggleAdmAllowed",
  "saveAdmAllowed",
  "engineSel",
  "engineConnector",
  "onEngineSelect",
  "engineDrawer",
  "closeEngineDrawer",
  "onEngineDrawerKey",
  "adminNav",
  "adminPage",
  "goAdminPage",
  "goAdminEntry",
  "adminMeOpen",
  "adminH1",
  "adminScroller",
  "focusAdminTitle",
  "adminIsAdmin",
  "adminCanOpen",
  "overview",
  "overviewLoading",
  "overviewFailed",
  "loadOverview",
  "startOverviewPolling",
  "stopOverviewPolling",
  "overviewAge",
  "overviewAttention",
  "overviewSetupLeft",
  "overviewStateLabel",
  "overviewStateIcon",
  "overviewAlertDetail",
  "overviewBackupLabel",
  "formatCompact",
  "runOverviewAction",
  "overviewShortcut",
  "restartPaths",
  "restartPending",
  "loadRestartStatus",
  "adminChangeNeedsRestart",
  "paletteOpen",
  "paletteQuery",
  "paletteIndex",
  "paletteInput",
  "paletteResults",
  "openPalette",
  "closePalette",
  "runPaletteItem",
  "onPaletteKey",
  "adminTab",
  "adminTabTitle",
  "usersList",
  "dashboardData",
  "configForm",
  "resetTarget",
  "newPasswordInput",
  "liveLogs",
  "dashMenu",
  "widgetPrefs",
  "dashboardScope",
  "setDashboardScope",
  "isSavingAdminConfig",
  "isWidgetVisible",
  "toggleWidgetVisibility",
  "allWidgetsList",
  "resetWidgetPrefs",
  "resetWidget",
  "resetAllMetrics",
  "exportUsage",
  "kpisInCategory",
  "chartsInCategory",
  "kpiGroups",
  "chartGroups",
  "kpiState",
  "chartSummary",
  "groupsList",
  "groupEdit",
  "groupEditFilter",
  "groupEditDirty",
  "groupEditAccounts",
  "groupEditOwnRules",
  "userEdit",
  "userEditDirty",
  "userEditGroupFilter",
  "userEditGroups",
  "userEditResult",
  "userEditOpen",
  "toggleUserEdit",
  "closeUserEdit",
  "saveUserEdit",
  "revokeUserAccess",
  "usersDesktopTargets",
  "admRoleLabel",
  "admNetProfileName",
  "admDesktopLabel",
  "admDesktopTitle",
  "loadUsers",
  "loadAdminStats",
  "renderDynamicDashboard",
  "startDashboardPolling",
  "stopDashboardPolling",
  "destroyAllCharts",
  "setUserSandboxQuota",
  "usersNetProfiles",
  "setUserNetworkProfile",
  "usersSearch",
  "usersSort",
  "usersPage",
  "usersPageCount",
  "pagedUsers",
  "filteredSortedUsers",
  "toggleUsersSort",
  "logFilters",
  "logAutoScroll",
  "logsConsoleRef",
  "filteredLogs",
  "logsLoading",
  "loadRecentLogs",
  "fmtLogTs",
  "adminDirtyStores",
  "adminDirtyCount",
  "adminPageSavable",
  "isSavingAdminPage",
  "adminPageChanges",
  "adminChangesOpen",
  "adminChangeLabel",
  "adminChangeValue",
  "adminChangeRevertible",
  "revertAdminChange",
  "adminConfirmLeave",
  "saveAdminPage",
  "discardAdminPage",
  "addDesktopTarget",
  "removeDesktopTarget",
  "setDefaultTarget",
  "downloadAgentBundle",
  "installShCmd",
  "installPs1Cmd",
  "copyInstallCmd",
  "securityOverview",
  "securityBusy",
  "loadSecurityOverview",
  "revokeAllSessions",
  "httpsStatus",
  "httpsBusy",
  "httpsRedirectUrl",
  "loadHttpsStatus",
  "toggleHttps",
  "setListen",
  "dashboardPollMs",
  "pollLabel",
  "pollFaster",
  "pollSlower",
  "livePollMs",
  "livePollLabel",
  "liveFaster",
  "liveSlower",
  "adminAutoOpen",
  "toggleAdminAutoOpen",
  "downloadBackup",
  "triggerRestore",
  "restoreScope",
  "transferModal",
  "closeTransferModal",
  "formatElapsed",
  "uploadWithModal",
  "downloadWithModal",
  "deleteUser",
  "restartServer",
  "loadAdminConfig",
  "remoteBackup",
  "remoteKeyFp",
  "remoteBackupBusy",
  "remoteRsyncPassword",
  "clearRsyncPassword",
  "remoteNextRunLabel",
  "remoteDateLabel",
  "loadRemoteBackup",
  "saveRemoteBackup",
  "uploadBackupKey",
  "testRemoteBackup",
  "sendRemoteBackup",
  "compressionCfg",
  "compressionSaving",
  "loadCompressionCfg",
  "saveCompressionCfg",
  "dbState",
  "dbForm",
  "dbTest",
  "dbSim",
  "dbJob",
  "dbBusy",
  "loadDatabase",
  "testDatabase",
  "saveDatabase",
  "simulateDatabase",
  "migrateDatabase",
  "revertDatabaseToSqlite",
  "voiceTest",
  "testVoiceConnection",
  "voiceModels",
  "loadVoiceModels",
  "imageTest",
  "imageModels",
  "imageKey",
  "loadImageAdmin",
  "testImageEngine",
  "imageTestLine",
  "loadImageModels",
  "saveImageKey",
  "setImageGroups",
  "toggleImageGroup",
  "imageGroupsMissing",
  "setImageSizesText",
  "imageSideChoices",
  "handleAdminWelcomeUpload",
  "handleAppInfoLogoUpload",
  "handleLoginLogoUpload",
  "openResetModal",
  "confirmReset",
  "homePreview",
  "customPreview",
  "MASCOT_PREVIEWS",
  "MASCOTTES_ADMIN",
  "activeMascot",
  "toggleMascot",
  "exportMetrics",
  "loadGroups",
  "groupRule",
  "groupEditOpen",
  "toggleGroupEdit",
  "closeGroupEdit",
  "saveGroupEdit",
  "confirmDeleteGroup",
  "admLlmAccessOptions",
  "loadAdmLlmAccessOptions",
  "admLlmAccessServersLabel",
  "admLlmAccessServersTitle",
  "admLlmAccessManageLabel",
  "admLlmAccessManageTitle",
  "admLlmAccessServersVia",
  "admLlmAccessManageVia",
  "axSites",
  "axSelected",
  "axExpanded",
  "axTrees",
  "axTreeLoading",
  "axLoading",
  "showAxModal",
  "openAxModal",
  "loadAxSites",
  "toggleAxSite",
  "toggleSelectAllAx",
  "deleteSite",
  "deleteCreds",
  "markStale",
  "bulkDelete",
  "bulkMarkStale",
  "confirmWipeAll",
  "promptsList",
  "promptsSelected",
  "promptsEditorText",
  "promptsEditorDirty",
  "promptsLoading",
  "promptsPreview",
  "promptsPreviewCats",
  "loadSystemPrompts",
  "selectPrompt",
  "savePrompt",
  "reloadPrompt",
  "restorePrompt",
  "isPromptModified",
  "refreshPreview",
  "promptsGrouped",
  "isPromptGroupCollapsed",
  "togglePromptGroup",
  "promptMeta",
  "fmtBytes",
  "execLoading",
  "execConfig",
  "execHealthcheck",
  "execExtraArgsText",
  "sandboxContainers",
  "staleNetContainers",
  "staleNetBusy",
  "recreateStaleNetContainers",
  "addNetworkProfile",
  "removeNetworkProfile",
  "netFields",
  "netPortsMode",
  "setPortsMode",
  "setProfileMode",
  "commitNetValue",
  "removeNetValue",
  "addNetPreset",
  "toggleProfile",
  "netModeKey",
  "netModeLabel",
  "netModeIcon",
  "netProfileSummary",
  "netProfileIssue",
  "loadExecConfig",
  "loadExecHealthcheck",
  "saveExecConfig",
  "loadSandboxContainers",
  "adminStopUserSandbox",
  "adminDestroyUserSandbox",
  "triggerSandboxGc",
  "obsScope",
  "obsLoading",
  "obsSummary",
  "obsFailures",
  "setObsScope",
  "kpiCategories",
] as const;

/** Libérations des consoles montées par un test : sans elles, leurs écouteurs `popstate` réagissent aux tests suivants. */
const liberations: (() => void)[] = [];
const vueDeTest = { ...Vue, onUnmounted: (f: () => void) => void liberations.push(f) } as typeof Vue;
afterEach(() => {
  for (const f of liberations.splice(0)) f();
});

function mount(
  route: (url: string, init?: RequestInit) => Response | Promise<Response>,
  ctxEnPlus: Partial<CtxAdmin> = {},
  account: { username: string; role: string; is_admin: number } = {
    username: "root",
    role: "admin",
    is_admin: 1,
  },
) {
  const fetchFaux = (url: string, init?: RequestInit): Promise<Response> => Promise.resolve(route(url, init));
  const toasts: string[] = [];
  const refs: RefsAdmin = {
    user: ref(account),
    isAdminView: ref(true),
  };
  const ctx: CtxAdmin = {
    showToast: (m) => toasts.push(m),
    openConfirm: () => Promise.resolve(true),
    openChoice: () => Promise.resolve("save"),
    nextTick: () => Vue.nextTick(),
    loadPublicConfig: () => undefined,
    systemAlert: ref(""),
    ...ctxEnPlus,
  };
  const A = setupAdmin(vueDeTest, refs, ctx, new HttpClient(new SessionManager(), fetchFaux));
  return { A, toasts };
}

describe("setupAdmin", () => {
  it("expose toutes les clés de l'ancienne surface", () => {
    const { A } = mount(() => json({}));
    expect(CLES_ANCIENNE_SURFACE.filter((k) => !(k in A))).toEqual([]);
  });

  it("n'expose pas les aides internes des familles", () => {
    const { A } = mount(() => json({}));
    for (const interne of ["release", "execConfigPayload", "storeSnapshot", "markAdminStoreClean"]) {
      expect(interne in A, interne).toBe(false);
    }
  });

  it("Métriques : un sondage n'annule pas un chargement plus long que son intervalle ; il reprend après la réponse", async () => {
    vi.useFakeTimers();
    try {
      let calls = 0;
      const { A } = mount((url) => {
        if (url === "/api/admin/stats-dynamic?layout=1")
          return json({ layout: [{ id: "kpi_users", type: "value", category: "activity" }] });
        if (!url.startsWith("/api/admin/stats-dynamic?scope_hours=")) return json({});
        calls++;
        return new Promise<Response>((r) =>
          setTimeout(() => r(json({ data: { kpi_users: { value: 3 } }, partial: true })), 8000),
        );
      });
      A.dashboardPollMs.value = 2000;
      A.startDashboardPolling();
      void A.loadAdminStats();
      await vi.advanceTimersByTimeAsync(7000);
      expect([calls, A.dashboardLoading.value, A.dashboardData.value.layout.length]).toEqual([1, true, 1]);
      expect(A.dashboardData.value.data["kpi_users"]).toBeUndefined();
      await vi.advanceTimersByTimeAsync(3500);
      expect(A.dashboardData.value.data["kpi_users"]).toEqual({ value: 3 });
      expect(calls).toBe(2);
      A.stopDashboardPolling();
    } finally {
      vi.useRealTimers();
    }
  });

  it("Métriques : mise en page une seule fois, puis les seuls widgets visibles ; le live suit sa propre cadence", async () => {
    const urls: string[] = [];
    const { A } = mount((url) => {
      if (url.startsWith("/api/admin/stats-dynamic")) urls.push(url);
      if (url === "/api/admin/stats-dynamic?layout=1")
        return json({
          layout: [
            { id: "kpi_users", type: "value", category: "activity" },
            { id: "system_load", type: "line", category: "system" },
            { id: "cache", type: "line", category: "system", default: false },
          ],
        });
      return json({ data: {}, partial: true });
    });
    A.startDashboardPolling();
    await A.loadAdminStats();
    await A.loadAdminStats();
    A.stopDashboardPolling();
    expect(urls).toEqual([
      "/api/admin/stats-dynamic?layout=1",
      "/api/admin/stats-dynamic?scope_hours=24&ids=kpi_users%2Csystem_load",
      "/api/admin/stats-dynamic?scope_hours=24&ids=kpi_users",
    ]);
    expect(A.lastUpdate.value).not.toBeNull();
    expect(A.updateFailure.value).toBe(false);
  });

  it("Métriques : sans minuteur live (pause), Actualiser recharge aussi les graphes live ; « Défaut » charge les widgets réaffichés", async () => {
    const urls: string[] = [];
    const { A } = mount((url) => {
      if (url.startsWith("/api/admin/stats-dynamic")) urls.push(url);
      if (url === "/api/admin/stats-dynamic?layout=1")
        return json({
          layout: [
            { id: "kpi_users", type: "value", category: "activity" },
            { id: "system_load", type: "line", category: "system" },
            { id: "cache", type: "line", category: "system", default: false },
          ],
        });
      return json({ data: {}, partial: true });
    });
    await A.loadAdminStats();
    await A.loadAdminStats();
    expect(urls.at(-1)).toBe("/api/admin/stats-dynamic?scope_hours=24&ids=kpi_users%2Csystem_load");
    A.toggleWidgetVisibility("cache");
    urls.length = 0;
    A.resetWidgetPrefs();
    await vi.waitFor(() =>
      expect(urls).toEqual(["/api/admin/stats-dynamic?scope_hours=24&ids=kpi_users%2Csystem_load"]),
    );
  });

  it("Métriques : « Défaut » recharge un widget masqué pendant un changement de période", async () => {
    const urls: string[] = [];
    const { A } = mount((url) => {
      if (url.startsWith("/api/admin/stats-dynamic")) urls.push(url);
      if (url === "/api/admin/stats-dynamic?layout=1")
        return json({
          layout: [
            { id: "kpi_users", type: "value", category: "activity" },
            { id: "system_load", type: "line", category: "system" },
          ],
        });
      return json({ data: {}, partial: true });
    });
    await A.loadAdminStats();
    A.toggleWidgetVisibility("system_load");
    A.setDashboardScope(720);
    await vi.waitFor(() => expect(urls.at(-1)).toContain("scope_hours=720&ids=kpi_users"));
    A.dashboardData.value.data["system_load"] = { periode: 24 };
    urls.length = 0;
    A.resetWidgetPrefs();
    await vi.waitFor(() =>
      expect(urls).toEqual(["/api/admin/stats-dynamic?scope_hours=720&ids=kpi_users%2Csystem_load"]),
    );
    A.setDashboardScope(24);
  });

  it("Métriques : la réponse lente d'une ancienne période n'écrase pas la nouvelle", async () => {
    let rendre: ((r: Response) => void) | null = null;
    let bloquer = false;
    const { A } = mount((url) => {
      if (url === "/api/admin/stats-dynamic?layout=1")
        return json({ layout: [{ id: "kpi_users", type: "value", category: "activity" }] });
      if (bloquer && url.includes("scope_hours=24"))
        return new Promise<Response>((r) => {
          rendre = r;
        });
      return json({ data: { kpi_users: { value: 7 } }, partial: true });
    });
    await A.loadAdminStats();
    bloquer = true;
    A.toggleWidgetVisibility("kpi_users");
    A.toggleWidgetVisibility("kpi_users");
    await vi.waitFor(() => expect(rendre).not.toBeNull());
    A.setDashboardScope(168);
    await vi.waitFor(() => expect(A.dashboardScope.value).toBe(168));
    await vi.waitFor(() => expect(A.dashboardLoading.value).toBe(false));
    (rendre as unknown as (r: Response) => void)(json({ data: { kpi_users: { value: 1 } } }));
    await new Promise((suite) => setTimeout(suite, 20));
    expect(A.dashboardData.value.data["kpi_users"]).toEqual({ value: 7 });
    A.setDashboardScope(24);
  });

  it("Métriques : changer la cadence relance le minuteur au nouveau rythme", async () => {
    vi.useFakeTimers();
    try {
      let calls = 0;
      const { A } = mount((url) => {
        if (url === "/api/admin/stats-dynamic?layout=1")
          return json({ layout: [{ id: "kpi_users", type: "value", category: "activity" }] });
        calls++;
        return json({ data: {}, partial: true });
      });
      A.startDashboardPolling();
      await A.loadAdminStats();
      const before = calls;
      A.pollSlower();
      const ms = A.dashboardPollMs.value;
      expect(ms).toBeGreaterThan(15000);
      await vi.advanceTimersByTimeAsync(ms - 1_000);
      expect(calls).toBe(before);
      await vi.advanceTimersByTimeAsync(1_500);
      expect(calls).toBe(before + 1);
      A.stopDashboardPolling();
    } finally {
      vi.useRealTimers();
    }
  });

  it("Métriques : en pause, aucun sondage ; la reprise recharge aussitôt et le choix est mémorisé", async () => {
    vi.useFakeTimers();
    try {
      let calls = 0;
      const { A } = mount((url) => {
        if (url === "/api/admin/stats-dynamic?layout=1")
          return json({ layout: [{ id: "kpi_users", type: "value", category: "activity" }] });
        calls++;
        return json({ data: { kpi_users: { value: 1 } }, partial: true });
      });
      A.startDashboardPolling();
      await A.loadAdminStats();
      A.toggleRefreshAuto();
      expect([A.refreshAuto.value, localStorage.getItem("elpis_dashboard_auto")]).toEqual([false, "0"]);
      const before = calls;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(calls).toBe(before);
      A.toggleRefreshAuto();
      await vi.advanceTimersByTimeAsync(0);
      expect(calls).toBe(before + 1);
      expect(localStorage.getItem("elpis_dashboard_auto")).toBe("1");
      A.stopDashboardPolling();
    } finally {
      vi.useRealTimers();
    }
  });

  it("Métriques : un échec est signalé, l'heure de la dernière mise à jour reste celle du dernier succès", async () => {
    let failed = false;
    const { A } = mount((url) => {
      if (url === "/api/admin/stats-dynamic?layout=1")
        return json({ layout: [{ id: "kpi_users", type: "value", category: "activity" }] });
      if (failed) return json({ detail: "indisponible" }, 503);
      return json({ data: { kpi_users: { value: 1 } }, partial: true });
    });
    await A.loadAdminStats();
    const success = A.lastUpdate.value;
    failed = true;
    await A.loadAdminStats();
    expect([A.updateFailure.value, A.lastUpdate.value]).toEqual([true, success]);
  });

  it("Journaux : l'historique vient des événements du journal commun, mis en forme comme le direct, avec les filtres proposés", async () => {
    const { A } = mount((url) => {
      if (!url.startsWith("/api/admin/logs/recent")) return json({});
      return json({
        logs: [{ id: 1, message: "12:00:00 - INFO - ignoré", level: "INFO" }],
        events: [
          { ts: 100, service: "main", category: "http", level: "INFO", message: "GET /api/chats → 200" },
          { ts: 101, service: "admin", category: "app", level: "WARNING", message: "lent", live: false },
          { ts: 102, service: "admin", category: "auth", level: "ERROR", message: "refus" },
        ],
        filters_applied: { limit: 300, services: null, levels: null, categories: null, since_ts: null },
        available_services: ["main", "admin"],
        available_levels: ["INFO", "ERROR"],
        available_categories: ["http", "auth"],
      });
    });
    await A.loadRecentLogs();
    expect(A.liveLogs.value.map((l) => [l.ts, l.message, l.level, l.service])).toEqual([
      [100, "[main/http] GET /api/chats → 200", "INFO", "main"],
      [102, "[admin/auth] refus", "ERROR", "admin"],
    ]);
    expect([A.availableServices.value, A.availableLevels.value]).toEqual([
      ["main", "admin"],
      ["INFO", "ERROR"],
    ]);
    expect([A.logsFailure.value, A.logsLastUpdate.value !== null]).toEqual([false, true]);
    await A.loadRecentLogs();
    expect(A.liveLogs.value).toHaveLength(2);
  });

  it("Journaux : le flux en direct n'est ouvert que sur la page, par lots de 200 ms, puis fermé en la quittant", () => {
    vi.useFakeTimers();
    try {
      const sources: { url: string; source: EventSourceLike & { ferme: boolean } }[] = [];
      const creerSourceJournal = (url: string): EventSourceLike => {
        const source = {
          readyState: 1,
          onopen: null,
          onerror: null,
          onmessage: null,
          ferme: false,
          close() {
            this.ferme = true;
          },
        } as EventSourceLike & { ferme: boolean };
        sources.push({ url, source });
        return source;
      };
      const { A } = mount(() => json({}), { createLogSource: creerSourceJournal });
      expect(sources).toHaveLength(0);
      A.followLog(true);
      A.followLog(true);
      expect(sources.map((s) => s.url)).toEqual(["/api/system-events?logs=1"]);
      const stream = sources[0]!.source;
      stream.onopen?.(new Event("open"));
      expect(A.streamOpen.value).toBe(true);
      const send = (o: unknown): void =>
        stream.onmessage?.(new MessageEvent("message", { data: JSON.stringify(o) }));
      send({ type: "log", message: "a", level: "INFO", ts: 5 });
      send({ type: "log", message: "b", level: "INFO", ts: 5, service: "core" });
      send({ type: "notification", data: { id: 1, user_id: 1 } });
      expect(A.liveLogs.value).toEqual([]);
      vi.advanceTimersByTime(200);
      expect(A.liveLogs.value.map((l) => [l.message, l.service])).toEqual([
        ["a", undefined],
        ["b", "core"],
      ]);
      expect(new Set(A.liveLogs.value.map((l) => l.id)).size).toBe(2);
      send({ type: "worker_recycling" });
      expect([stream.ferme, A.streamOpen.value]).toEqual([true, false]);
      vi.advanceTimersByTime(750);
      expect(sources).toHaveLength(2);
      A.followLog(false);
      expect(sources[1]!.source.ferme).toBe(true);
      vi.advanceTimersByTime(10_000);
      expect(sources).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("Journaux : un historique filtré remplace le tampon, même plein de lignes plus récentes ; seule la dernière demande écrit", async () => {
    const received: string[] = [];
    let release: (() => void) | null = null;
    const { A } = mount((url) => {
      if (!url.startsWith("/api/admin/logs/recent")) return json({});
      received.push(url);
      if (url.includes("levels=ERROR"))
        return new Promise<Response>((r) => {
          release = () =>
            r(json({ events: [{ ts: 1, service: "a", category: "b", level: "ERROR", message: "lente" }] }));
        });
      if (url.includes("levels=WARN"))
        return json({ events: [{ ts: 2, service: "a", category: "b", level: "WARN", message: "rapide" }] });
      return json({ events: [] });
    });
    A.liveLogs.value = Array.from({ length: 800 }, (_, i) => ({
      id: String(i),
      ts: 1000 + i,
      message: "m" + i,
      level: "INFO",
    }));
    A.logFilters.value.levels = ["ERROR"];
    const slow = A.loadRecentLogs();
    A.logFilters.value.levels = ["WARN"];
    await A.loadRecentLogs();
    (release as unknown as () => void)();
    await slow;
    expect(
      A.liveLogs.value.map((l) => l.message).filter((m) => m !== undefined && !m.startsWith("m")),
    ).toEqual(["[a/b] rapide"]);
    expect(A.liveLogs.value).toHaveLength(1);
    expect(A.logsLoading.value).toBe(false);
  });

  it("Journaux : le rattrapage ne part pas pendant un rechargement complet, ni sur un flux refusé ; réponse pleine : remplacement", async () => {
    vi.useFakeTimers();
    try {
      const sources: EventSourceLike[] = [];
      const creerSourceJournal = (): EventSourceLike => {
        const s = {
          readyState: 1,
          onopen: null,
          onerror: null,
          onmessage: null,
          close() {},
        } as unknown as EventSourceLike;
        sources.push(s);
        return s;
      };
      const urls: string[] = [];
      let rendreFiltre: (() => void) | null = null;
      let full = false;
      const { A } = mount(
        (url) => {
          if (!url.startsWith("/api/admin/logs/recent")) return json({});
          urls.push(url);
          if (url.includes("levels=ERROR") && !url.includes("since_ts"))
            return new Promise<Response>((r) => {
              rendreFiltre = () =>
                r(json({ events: [{ ts: 1, service: "a", category: "b", level: "ERROR", message: "e" }] }));
            });
          if (url.includes("since_ts") && full)
            return json({
              events: Array.from({ length: 800 }, (_, i) => ({
                ts: 2000 + i,
                service: "a",
                category: "b",
                level: "INFO",
                message: "p" + i,
              })),
            });
          return json({ events: [] });
        },
        { createLogSource: creerSourceJournal },
      );
      A.liveLogs.value = [{ id: "x", ts: 1000, message: "m", level: "INFO" }];
      A.followLog(true);
      sources[0]!.onopen?.(new Event("open"));
      await vi.advanceTimersByTimeAsync(1_600);
      A.logFilters.value.levels = ["ERROR"];
      await vi.advanceTimersByTimeAsync(0);
      expect(rendreFiltre).not.toBeNull();
      // Reconnexion pendant le rechargement filtré : aucun rattrapage, le filtre l'emporte.
      sources[0]!.onopen?.(new Event("open"));
      await vi.advanceTimersByTimeAsync(1_600);
      expect(urls.some((u) => u.includes("since_ts"))).toBe(false);
      (rendreFiltre as unknown as () => void)();
      await vi.advanceTimersByTimeAsync(0);
      expect(A.liveLogs.value.map((l) => l.level)).toEqual(["ERROR"]);
      // Flux refusé : rien n'est rattrapé.
      sources[0]!.onopen?.(new Event("open"));
      sources[0]!.onmessage?.(new MessageEvent("message", { data: '{"type":"log_unavailable"}' }));
      await vi.advanceTimersByTimeAsync(1_600);
      expect(urls.some((u) => u.includes("since_ts"))).toBe(false);
      // Réponse pleine (800) : le tampon est rechargé en remplaçant.
      await vi.advanceTimersByTimeAsync(5_000);
      full = true;
      sources[1]!.onopen?.(new Event("open"));
      await vi.advanceTimersByTimeAsync(1_600);
      expect(urls.filter((u) => u.includes("since_ts=") && u.includes("limit=800"))).toHaveLength(1);
      expect(urls.at(-1)).toContain("limit=300");
      expect(urls.at(-1)).not.toContain("since_ts");
      A.followLog(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("Journaux : log_replaced ferme le flux sans réessai minuté ; il rouvre au retour de visibilité", async () => {
    vi.useFakeTimers();
    const hide = (yes: boolean): void => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => yes });
      document.dispatchEvent(new Event("visibilitychange"));
    };
    try {
      const sources: (EventSourceLike & { ferme: boolean })[] = [];
      const creerSourceJournal = (): EventSourceLike => {
        const s = {
          readyState: 1,
          onopen: null,
          onerror: null,
          onmessage: null,
          ferme: false,
          close() {
            this.ferme = true;
          },
        } as EventSourceLike & { ferme: boolean };
        sources.push(s);
        return s;
      };
      const { A } = mount(() => json({ events: [] }), { createLogSource: creerSourceJournal });
      A.followLog(true);
      sources[0]!.onopen?.(new Event("open"));
      sources[0]!.onmessage?.(new MessageEvent("message", { data: '{"type":"log_replaced"}' }));
      expect([sources[0]!.ferme, A.streamOpen.value, A.streamUnavailable.value]).toEqual([
        true,
        false,
        false,
      ]);
      await vi.advanceTimersByTimeAsync(120_000);
      expect(sources).toHaveLength(1);
      hide(true);
      hide(false);
      expect(sources).toHaveLength(2);
      A.followLog(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("Journaux : reconnexion, rattrapage depuis la dernière ligne reçue ; refus du serveur, reprise espacée ; onglet masqué, flux fermé", async () => {
    vi.useFakeTimers();
    const hide = (yes: boolean): void => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => yes });
      document.dispatchEvent(new Event("visibilitychange"));
    };
    try {
      const sources: (EventSourceLike & { ferme: boolean })[] = [];
      const creerSourceJournal = (): EventSourceLike => {
        const source = {
          readyState: 1,
          onopen: null,
          onerror: null,
          onmessage: null,
          ferme: false,
          close() {
            this.ferme = true;
          },
        } as EventSourceLike & { ferme: boolean };
        sources.push(source);
        return source;
      };
      const urls: string[] = [];
      const { A } = mount(
        (url) => {
          if (url.startsWith("/api/admin/logs/recent")) urls.push(url);
          return json({
            events: [{ ts: 50, service: "s", category: "c", level: "INFO", message: "rattrapée" }],
          });
        },
        { createLogSource: creerSourceJournal },
      );
      const send = (i: number, o: unknown): void =>
        sources[i]!.onmessage?.(new MessageEvent("message", { data: JSON.stringify(o) }));
      A.logFilters.value = { services: [], levels: [], categories: [], query: "" };
      await Vue.nextTick();
      A.followLog(true);
      sources[0]!.onopen?.(new Event("open"));
      send(0, { type: "log", message: "x", level: "INFO", ts: 40 });
      await vi.advanceTimersByTimeAsync(200);
      send(0, { type: "worker_recycling" });
      await vi.advanceTimersByTimeAsync(750);
      sources[1]!.onopen?.(new Event("open"));
      await vi.advanceTimersByTimeAsync(1_000);
      expect(urls).toEqual([]);
      await vi.advanceTimersByTimeAsync(600);
      expect(urls).toEqual(["/api/admin/logs/recent?limit=800&since_ts=40"]);
      expect(A.liveLogs.value.map((l) => l.ts)).toEqual([40, 50]);
      // Refus : « Direct indisponible », reprises à 5 s puis 10 s.
      send(1, { type: "log_unavailable" });
      expect([A.streamUnavailable.value, A.streamOpen.value, sources[1]!.ferme]).toEqual([true, false, true]);
      await vi.advanceTimersByTimeAsync(4_900);
      expect(sources).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(200);
      expect(sources).toHaveLength(3);
      sources[2]!.onopen?.(new Event("open"));
      send(2, { type: "log_unavailable" });
      await vi.advanceTimersByTimeAsync(9_900);
      expect(sources).toHaveLength(3);
      await vi.advanceTimersByTimeAsync(200);
      expect(sources).toHaveLength(4);
      // Accepté : indisponibilité levée après le délai de confirmation.
      sources[3]!.onopen?.(new Event("open"));
      await vi.advanceTimersByTimeAsync(1_600);
      expect(A.streamUnavailable.value).toBe(false);
      // Onglet masqué : flux fermé, pas de reprise ; retour : réouverture.
      hide(true);
      expect(sources[3]!.ferme).toBe(true);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(sources).toHaveLength(4);
      hide(false);
      expect(sources).toHaveLength(5);
      A.followLog(false);
    } finally {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
      vi.useRealTimers();
    }
  });

  it("modérateur : #audit, #logs/security, navigation et palette l'amènent sur Journaux › Technique, avec avertissement, sans requête d'audit", async () => {
    for (const anchor of ["#audit", "#logs/security"]) {
      location.hash = anchor;
      try {
        const urls: string[] = [];
        const { A, toasts } = mount(
          (u) => {
            urls.push(u);
            return json({});
          },
          {},
          { username: "mo", role: "moderator", is_admin: 2 },
        );
        expect([A.adminTab.value, A.adminCurrentTab.value]).toEqual(["logs", "technical"]);
        expect(toasts).toEqual(["Le journal de sécurité est réservé aux administrateurs."]);
        A.openPalette();
        const targets = A.paletteResults.value.map((r) => r.page + "/" + (r.tab ?? ""));
        expect(targets).not.toContain("logs/security");
        expect(targets).toContain("activity/tool-calls");
        A.closePalette();
        await A.goAdminPage("overview");
        expect(await A.goAdminPage("audit")).toBe(true);
        expect([A.adminTab.value, A.adminCurrentTab.value]).toEqual(["logs", "technical"]);
        expect(await A.goAdminPage("logs", "security")).toBe(true);
        expect(A.adminCurrentTab.value).toBe("technical");
        expect(A.openableTabs("logs").map((o) => o.id)).toEqual(["technical"]);
        expect(urls.filter((u) => u.startsWith("/api/admin/audit"))).toEqual([]);
        const { A: B } = mount(() => json({}));
        expect([B.adminTab.value, B.adminCurrentTab.value]).toEqual(["logs", "security"]);
      } finally {
        location.hash = "";
      }
    }
  });

  it("anciennes ancres : #runs, #tool-calls, #observability et #audit ouvrent le bon onglet", () => {
    const expected: Record<string, [string, string]> = {
      "#runs": ["activity", "runs"],
      "#tool-calls": ["activity", "tool-calls"],
      "#observability": ["activity", "tool-calls"],
      "#audit": ["logs", "security"],
      "#logs": ["logs", "technical"],
      "#activity": ["activity", "runs"],
      "#activity/tool-calls": ["activity", "tool-calls"],
      "#logs/inconnu": ["logs", "technical"],
    };
    for (const [anchor, [page, tab]] of Object.entries(expected)) {
      location.hash = anchor;
      try {
        const { A } = mount(() => json({}));
        expect([anchor, A.adminTab.value, A.adminCurrentTab.value]).toEqual([anchor, page, tab]);
      } finally {
        location.hash = "";
      }
    }
  });

  it("changer d'onglet écrit l'ancre dans l'historique ; Précédent / Suivant suit page et onglet", async () => {
    const fenetre = window as unknown as { __ADMIN_ONLY_MODE__?: boolean };
    fenetre.__ADMIN_ONLY_MODE__ = true;
    location.hash = "#logs/technical";
    try {
      const { A } = mount(() => json({}));
      expect(await A.goAdminTab("logs", "security")).toBe(true);
      await Vue.nextTick();
      expect(location.hash).toBe("#logs/security");
      await A.goAdminPage("activity");
      await Vue.nextTick();
      expect(location.hash).toBe("#activity/runs");
      location.hash = "#logs/technical";
      window.dispatchEvent(new PopStateEvent("popstate"));
      await new Promise((r) => setTimeout(r, 0));
      expect([A.adminTab.value, A.adminCurrentTab.value]).toEqual(["logs", "technical"]);
      location.hash = "#logs/security";
      window.dispatchEvent(new PopStateEvent("popstate"));
      await new Promise((r) => setTimeout(r, 0));
      expect(A.adminCurrentTab.value).toBe("security");
    } finally {
      fenetre.__ADMIN_ONLY_MODE__ = false;
      location.hash = "";
    }
  });

  it("popstate : un modérateur qui revient sur #audit atterrit sur Technique avec l'avertissement", async () => {
    const fenetre = window as unknown as { __ADMIN_ONLY_MODE__?: boolean };
    fenetre.__ADMIN_ONLY_MODE__ = true;
    try {
      const { A, toasts } = mount(() => json({}), {}, { username: "mo", role: "moderator", is_admin: 2 });
      await A.goAdminPage("accounts");
      await A.goAdminPage("overview");
      location.hash = "#audit";
      window.dispatchEvent(new PopStateEvent("popstate"));
      await new Promise((r) => setTimeout(r, 0));
      expect([A.adminTab.value, A.adminCurrentTab.value]).toEqual(["logs", "technical"]);
      expect(toasts.length).toBe(1);
      expect(location.hash).toBe("#logs/technical");
    } finally {
      fenetre.__ADMIN_ONLY_MODE__ = false;
      location.hash = "";
    }
  });

  it("Précédent vers une ancre nue revient au premier onglet, sans nouvelle entrée d'historique", async () => {
    const fenetre = window as unknown as { __ADMIN_ONLY_MODE__?: boolean };
    fenetre.__ADMIN_ONLY_MODE__ = true;
    location.hash = "#logs";
    try {
      const { A } = mount(() => json({}));
      expect(location.hash).toBe("#logs/technical");
      await A.goAdminTab("logs", "security");
      await Vue.nextTick();
      expect(location.hash).toBe("#logs/security");
      location.hash = "#logs";
      window.dispatchEvent(new PopStateEvent("popstate"));
      await new Promise((r) => setTimeout(r, 0));
      await Vue.nextTick();
      expect(A.adminCurrentTab.value).toBe("technical");
      expect(location.hash).toBe("#logs/technical");
    } finally {
      fenetre.__ADMIN_ONLY_MODE__ = false;
      location.hash = "";
    }
  });

  it("l'onglet d'admin mémorisé ne survit pas au changement de compte", async () => {
    const user = ref<{ username: string; role: string; is_admin: number } | null>({
      username: "root",
      role: "admin",
      is_admin: 1,
    });
    const refs: RefsAdmin = { user, isAdminView: ref(true) };
    const ctx: CtxAdmin = {
      showToast: () => undefined,
      openConfirm: () => Promise.resolve(true),
      openChoice: () => Promise.resolve("save"),
      nextTick: () => Vue.nextTick(),
      loadPublicConfig: () => undefined,
      systemAlert: ref(""),
    };
    const scope = Vue.effectScope();
    try {
      const A = scope.run(() =>
        setupAdmin(
          vueDeTest,
          refs,
          ctx,
          new HttpClient(new SessionManager(), () => Promise.resolve(json({}))),
        ),
      )!;
      await A.goAdminPage("logs", "security");
      user.value = null;
      await Vue.nextTick();
      user.value = { username: "mo", role: "moderator", is_admin: 2 };
      await Vue.nextTick();
      expect(await A.goAdminPage("logs")).toBe(true);
      await Vue.nextTick();
      expect([A.adminTab.value, A.adminCurrentTab.value]).toEqual(["logs", "technical"]);
    } finally {
      scope.stop();
    }
  });

  it("palette : les onglets des pages y figurent et mènent au bon onglet", async () => {
    const { A } = mount(() => json({}));
    A.openPalette();
    A.paletteQuery.value = "Journaux › Sécurité";
    await Vue.nextTick();
    const r = A.paletteResults.value.find((x) => x.page === "logs" && x.tab === "security");
    expect(r?.label).toBe("Journaux › Sécurité");
    await A.runPaletteItem(r);
    expect([A.adminTab.value, A.adminCurrentTab.value]).toEqual(["logs", "security"]);
    A.openPalette();
    A.paletteQuery.value = "Appels d";
    await Vue.nextTick();
    await A.runPaletteItem(A.paletteResults.value.find((x) => x.tab === "tool-calls"));
    expect([A.adminTab.value, A.adminCurrentTab.value]).toEqual(["activity", "tool-calls"]);
  });

  it("palette: a field result flashes its element, whatever quotes or backslashes its name holds", async () => {
    const { A } = mount(() => json({}));
    for (const field of ["config:plain.name", 'config:a"b', "config:a\\b", 'config:\\"x']) {
      const el = document.createElement("input");
      el.setAttribute("data-field", field);
      document.body.append(el);
      const result: PaletteResult = {
        kind: "field",
        label: field,
        icon: "",
        page: "overview",
        field,
        keywords: "",
        key: field,
        kindLabel: "",
        segs: [],
      };
      try {
        await A.runPaletteItem(result);
        expect(el.classList.contains("adm-flash"), field).toBe(true);
      } finally {
        el.remove();
      }
    }
  });

  it("Journaux : l'horodatage porte la date et l'heure", () => {
    const { A } = mount(() => json({}));
    const ts = new Date(2026, 10, 7, 20, 41, 5).getTime() / 1000;
    expect(A.fmtLogTs(ts)).toBe("07/11 20:41:05");
    expect(A.fmtLogTs(null)).toBe("");
  });

  it("Journaux : l'horodatage suit la langue de l'interface", async () => {
    const { A } = mount(() => json({}));
    const ts = new Date(2026, 10, 7, 20, 41, 5).getTime() / 1000;
    await changeLanguage("en");
    try {
      expect(A.fmtLogTs(ts)).toBe("11/07 20:41:05");
    } finally {
      await changeLanguage("fr");
    }
  });

  it("navigue entre pages selon le rôle et retient la page de l'entrée", async () => {
    const { A } = mount(() => json({}));
    expect(A.adminTab.value).toBe("overview");
    expect(await A.goAdminPage("accounts")).toBe(true);
    expect(A.adminTab.value).toBe("accounts");
    expect(A.adminPage.value.label).toBe("Comptes");
    expect(await A.goAdminPage("inconnue")).toBe(false);
    expect(A.adminNav.value.map((e) => e.id)).toContain("sandbox");
  });

  it("réinitialisation d'un mot de passe : la saisie est effacée une fois acceptée", async () => {
    const body: unknown[] = [];
    const { A } = mount((url, init) => {
      if (url === "/api/admin/reset-password") body.push(JSON.parse(String(init?.body)));
      return json({ ok: true });
    });
    A.openResetModal({ id: 7, username: "bob" } as CompteConsole);
    A.newPasswordInput.value = "Nouveau-mot-1";
    await A.confirmReset();
    expect(body).toEqual([{ target_id: 7, new_password: "Nouveau-mot-1" }]);
    expect(A.newPasswordInput.value).toBe("");
  });

  it("écoute et HTTPS : un redémarrage refusé par le serveur est signalé, pas annoncé", async () => {
    const { A, toasts } = mount((url) =>
      url === "/api/admin/security/listen"
        ? json({ ok: false, listen: "local", main_restarted: false })
        : url === "/api/admin/security/https"
          ? json({ ok: false, enabled: true, urls: { admin: "https://h:8443" }, main_restarted: false })
          : json({}),
    );
    A.httpsStatus.value = { listen: "lan", enabled: false } as typeof A.httpsStatus.value;
    await A.setListen("local");
    await A.toggleHttps();
    expect(toasts).toEqual([translate(MANUAL_RESTART), translate(MANUAL_RESTART)]);
    expect(A.httpsRedirectUrl.value).toBe("");
  });

  it("habillages personnels : défauts remplis, interrupteur et plafond envoyés par le patch de config", async () => {
    const envoyes: unknown[] = [];
    const { A } = mount((url, init) => {
      if (url.startsWith("/api/admin/config-file"))
        return json({ content: JSON.stringify({ skins: { dir: "x" } }) });
      if (url === "/api/admin/config" && init?.method === "PATCH")
        envoyes.push(JSON.parse(String(init.body)));
      return json({ ok: true });
    });
    await A.loadAdminConfig("main");
    A.adminTab.value = "appearance";
    const form = A.configForm.value as unknown as { skins: { user_custom: boolean; user_max: number } };
    expect(form.skins).toMatchObject({ user_custom: true, user_max: 10 });
    expect(A.adminPageChanges.value).toEqual([]);
    form.skins.user_custom = false;
    form.skins.user_max = 3;
    expect(A.adminPageChanges.value.map((c) => c.path).sort()).toEqual([
      "skins.user_custom",
      "skins.user_max",
    ]);
    expect(await A.saveAdminPage()).toBe(true);
    const body = envoyes[0] as { changes: { path: string; to: unknown }[] };
    expect(Object.fromEntries(body.changes.map((c) => [c.path, c.to]))).toEqual({
      "skins.user_custom": false,
      "skins.user_max": 3,
    });
  });

  it("one machine written alone is a list of one: shown, kept when a machine is added, and saved with the page's starting values", async () => {
    const sent: { changes: { path: string; from?: unknown; to?: unknown }[] }[] = [];
    const alone = { name: "solo", os: "win", agent_url: "http://10.0.0.5:8765", agent_token: "********" };
    const { A } = mount((url, init) => {
      if (url.startsWith("/api/admin/config-file"))
        return json({ content: JSON.stringify({ desktop: { targets: alone } }) });
      if (url === "/api/admin/config" && init?.method === "PATCH") sent.push(JSON.parse(String(init.body)));
      return json({ ok: true, applied: 1 });
    });
    await A.loadAdminConfig("main");
    A.adminTab.value = "vision";
    const form = A.configForm.value as unknown as { desktop: { targets: Record<string, unknown>[] } };
    expect(form.desktop.targets).toEqual([alone]);
    expect(A.adminPageChanges.value).toEqual([]);
    A.addDesktopTarget();
    Object.assign(form.desktop.targets[1] ?? {}, {
      name: "new",
      agent_url: "http://10.0.0.6:8765",
      agent_token: "typed",
    });
    expect(await A.saveAdminPage()).toBe(true);
    const added = [alone, { ...form.desktop.targets[1] }];
    (form.desktop.targets[0] ?? {}).os = "linux";
    expect(await A.saveAdminPage()).toBe(true);
    expect(sent.map((s) => s.changes)).toEqual([
      [{ path: "desktop.targets", from: alone, to: added }],
      [{ path: "desktop.targets", from: added, to: [{ ...alone, os: "linux" }, added[1]] }],
    ]);
  });

  it("une page sans modification ne propose rien à enregistrer ; la garde de sortie laisse partir", async () => {
    const { A } = mount(() => json({}));
    expect(A.adminDirtyCount.value).toBe(0);
    expect(await A.adminConfirmLeave()).toBe(true);
    expect(await A.saveAdminPage()).toBe(true);
  });

  it("détail des modifications : une clé secrète est dite « modifiée » sans valeur, ses voisines gardent la leur, l'enregistrement envoie la vraie valeur", async () => {
    const envoyes: unknown[] = [];
    const { A } = mount((url, init) => {
      if (url.startsWith("/api/admin/config-file"))
        return json({
          content: JSON.stringify({ voice: { stt: { token: "********", model: "m1" } } }),
        });
      if (url === "/api/admin/config" && init?.method === "PATCH")
        envoyes.push(JSON.parse(String(init.body)));
      return json({ ok: true });
    });
    await A.loadAdminConfig("main");
    A.adminTab.value = "voice";
    const form = A.configForm.value as unknown as {
      voice: { stt: { token: string; model: string }; tts: { token: string } };
    };
    expect(form.voice.stt.token).toBe("********");
    form.voice.tts.token = "jeton-secret-1";
    form.voice.stt.token = "nouvelle-cle";
    form.voice.stt.model = "m2";
    const rows = A.adminPageChanges.value;
    expect(rows.map((c) => [c.path, A.adminChangeSecret(c)]).sort()).toEqual([
      ["voice.stt.model", false],
      ["voice.stt.token", true],
      ["voice.tts.token", true],
    ]);
    expect(A.adminChangeValue(rows.find((c) => c.path === "voice.stt.model")?.after)).toBe("m2");
    expect(await A.saveAdminPage()).toBe(true);
    const body = envoyes[0] as { changes: { path: string; to: unknown }[] };
    expect(Object.fromEntries(body.changes.map((c) => [c.path, c.to]))).toEqual({
      "voice.tts.token": "jeton-secret-1",
      "voice.stt.token": "nouvelle-cle",
      "voice.stt.model": "m2",
    });
  });

  it("chemins de secrets de config.json (miroir de SECRETS_MASQUES) reconnus ; réglages de jetons non secrets laissés", () => {
    const { A } = mount(() => json({}));
    for (const path of [
      "llama.api_key",
      "rag.embed.api_key",
      "rag.service_token",
      "rag.qdrant_api_key",
      "agent_memory.qdrant_api_key",
      "agent_memory.embed_api_key",
      "voice.stt.token",
      "voice.tts.token",
      "app.session_secret",
      "app.encryption_key",
      "mcp.local_token",
      "image.api_key_enc",
    ])
      expect(A.adminChangeSecret({ path }), path).toBe(true);
    expect(A.adminChangeSecret({ path: "metrics.scrape_token" })).toBe(true);
    for (const path of [
      "llama.max_tokens",
      "compaction.threshold_tokens",
      "mcp.tokens.max_days",
      "rag.embed.model",
      "security.password_policy.min_length",
    ])
      expect(A.adminChangeSecret({ path }), path).toBe(false);
  });

  it("palette : la page SSO OpenID Connect se trouve par ses mots-clés (oidc, openid, sso, entreprise)", () => {
    const { A } = mount(() => json({}));
    for (const q of ["oidc", "openid", "sso", "entreprise"]) {
      A.openPalette();
      A.paletteQuery.value = q;
      expect(
        A.paletteResults.value.some((r) => r.page === "oidc" && r.label === "SSO OpenID Connect"),
        q,
      ).toBe(true);
      A.closePalette();
    }
  });

  it("la palette classe les pages avant les réglages et retrouve un réglage par son libellé", () => {
    const { A } = mount(() => json({}));
    A.openPalette();
    expect(A.paletteResults.value.length).toBeGreaterThan(5);
    A.paletteQuery.value = "sessions";
    const premiers = A.paletteResults.value.slice(0, 3).map((r) => r.label);
    expect(premiers.join(" ")).toContain("sessions");
    A.closePalette();
  });

  it("charge les comptes et expose tri, filtre et pages", async () => {
    const account = {
      id: 1,
      username: "alice",
      is_admin: 1,
      created_at: 1,
      avatar: null,
      suspended_at: 0,
      suspended_by: null,
      group_names: "",
      group_ids: [],
      sandbox_quota_mb: 0,
      network_profile_id: "isolated",
      forced_network_profile_id: "",
      sandbox_used_mb: 0,
      llm_engine_keys: null,
      llm_can_manage_models: null,
      llm_effective_engine_keys: null,
      llm_engine_source: "admin",
      llm_effective_can_manage_models: true,
      llm_manage_source: "admin",
    };
    const { A } = mount((url) =>
      url.startsWith("/api/admin/users-with-groups")
        ? json({
            users: [account, { ...account, id: 2, username: "bob", is_admin: 0 }],
            network_profiles: [],
            desktop_targets: [],
          })
        : json({ engines: [] }),
    );
    await A.loadUsers();
    expect(A.pagedUsers.value.map((u) => u.username)).toEqual(["alice", "bob"]);
    A.usersSearch.value = "bo";
    expect(A.filteredSortedUsers.value.map((u) => u.username)).toEqual(["bob"]);
    A.usersSearch.value = "";
    A.toggleUsersSort("username");
    A.toggleUsersSort("username");
    expect(A.pagedUsers.value.map((u) => u.username)).toEqual(["bob", "alice"]);
  });

  it("logo de l'application : le choix ouvre le recadrage, l'image validée remplace le logo du formulaire", async () => {
    const { A, toasts } = mount(() => json({}));
    A.configForm.value = {
      app_info: { logo_b64: "", use_welcome_image: true },
    } as unknown as typeof A.configForm.value;
    const field = document.createElement("input");
    field.type = "file";
    const brute = new File([new Uint8Array(32)], "logo.svg", { type: "image/svg+xml" });
    Object.defineProperty(field, "files", { value: [brute] });
    A.handleAppInfoLogoUpload({ target: field } as unknown as Event);
    expect(A.logoToCrop.value).toBe(brute);
    expect(A.configForm.value?.app_info.logo_b64).toBe("");
    A.applyCroppedLogo(new File([new Uint8Array([1, 2, 3])], "logo.png", { type: "image/png" }));
    expect(A.logoToCrop.value).toBeNull();
    await vi.waitFor(() => expect(A.configForm.value?.app_info.logo_b64).toBe("data:image/png;base64,AQID"));
    expect(A.configForm.value?.app_info.use_welcome_image).toBe(false);
    A.handleAppInfoLogoUpload({ target: field } as unknown as Event);
    A.logoCropError("Image illisible.");
    expect([A.logoToCrop.value, toasts]).toEqual([null, ["Image illisible."]]);
  });
});
