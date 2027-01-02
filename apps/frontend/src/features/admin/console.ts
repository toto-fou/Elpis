// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/console.ts — composition of the administration console (`setupAdmin`): page families, links between them and flat surface read by the root. */
import { reactive } from "vue";

import type { HttpClient } from "../../platform/http/client";
import { createSecretsApi } from "../secrets/api";
import { createSecretsManager } from "../secrets/manager";
import { createAgentsAdmin } from "./agents";
import { createRoutinesAdmin } from "./routines";
import { createOverview } from "./overview";
import { createAx } from "./ax";
import { createAccounts } from "./accounts";
import { createCompaction } from "./compaction";
import { createConfig } from "./config";
import { createDatabase } from "./database";
import { createSaving } from "./saving";
import { createAdminState } from "./state";
import type { BaseAdmin, AdminLinks } from "./state";
import { setupAdminToolHosts } from "./tool-hosts";
import { createEngines } from "./engines";
import { createFolders } from "./folders";
import { createHistory } from "./history";
import { createSecurityLog } from "./security-log";
import { createGroups } from "./groups";
import { createIdentity } from "./identity";
import { createAccountLinking } from "./account-linking";
import { createLogging } from "./logging";
import { createLogs } from "./logs";
import { createActivity } from "./activity";
import type { Feed, Shown } from "./activity";
import { originName } from "./measure-rows";
import { createMetrics } from "./metrics";
import { createNavigation } from "./navigation";
import { createToolCalls } from "./tool-calls";
import { createMcpServers } from "./mcp-servers";
import { setupAdminMcp } from "./mcp-tools";
import { createPalette } from "./palette";
import { setupAdminPrometheus } from "./prometheus";
import { createProbes } from "./probes";
import { createPrompts } from "./prompts";
import { NAV_ADMIN } from "./registry";
import { createRemoteBackup } from "./remote-backup";
import { createRetention } from "./retention";
import { createRights } from "./rights";
import { createRuns } from "./runs";
import { createSandboxAdmin } from "./sandbox";
import { createSecurity } from "./security";
import { createServer } from "./server";
import { createSettings } from "./settings/values";
import { createToday, hasDay } from "./today";
import { createTransfers } from "./transfers";
import type { CtxAdmin, RefsAdmin, VueApi } from "./types";
import { t } from "../../platform/i18n";
import { mascotLabel } from "../../utils/look-names";

export function setupAdmin(vue: VueApi, refs: RefsAdmin, ctx: CtxAdmin, http: HttpClient) {
  const e = createAdminState(vue);
  /** Filled once every family exists: a family reads it in its functions, never while it is built. */
  const links = {} as AdminLinks;
  const b: BaseAdmin = {
    http,
    vue,
    refs,
    ctx,
    nav: NAV_ADMIN,
    e,
    links,
    isAdmin: () => !!(refs.user.value && refs.user.value.role === "admin"),
  };

  const { release: releaseNavigation, ...navigation } = createNavigation(b);
  const security = createSecurity(b);
  const server = createServer(b);
  const preview = createOverview(b);
  const shared = createActivity(http);
  const { activity, follow } = shared;
  const { releaseFolders, ...folders } = createFolders(b);
  const { metricsFeed, ...metrics } = createMetrics(http, shared, folders.folderSizes);
  const { runsFeed, ...runs } = createRuns(http, shared);
  const { toolCallsFeed, ...toolCalls } = createToolCalls(http, shared);
  /** Opens a run from another page. */
  async function openRun(id: string): Promise<void> {
    if (await navigation.goAdminPage("runs")) runs.runs.find(id);
  }
  /** Opens a page of Activity on what another page shows a part of. */
  async function openActivity(
    page: "metrics" | "runs" | "tool-calls",
    period: "day" | "week",
    origin = "",
    outcome: "" | "failed" = "",
  ): Promise<void> {
    if (!(await navigation.goAdminPage(page))) return;
    activity.show(period);
    activity.filters = origin ? { origin: { value: origin, name: originName(origin) } } : {};
    runs.runs.outcome = toolCalls.toolCalls.outcome = outcome;
  }
  const retention = createRetention(b);
  const { release: releaseLogs, ...logs } = createLogs(b);
  const transfers = createTransfers(b);
  const remoteBackup = createRemoteBackup(b);
  const rights = createRights(b);
  const accounts = createAccounts(b);
  const compaction = createCompaction(b);
  const database = createDatabase(b);
  const prompts = createPrompts(b);
  const { execConfigPayload, ...sandbox } = createSandboxAdmin(b);
  const agents = createAgentsAdmin(b);
  const routinesAdmin = createRoutinesAdmin(b);
  const logging = createLogging(b);
  const identity = createIdentity(b);
  const link = createAccountLinking(b, identity);
  const groups = createGroups(b, accounts, identity);
  const config = createConfig(b);
  const settings = createSettings(b, {
    get toolCategories() {
      return routinesAdmin.toolCategories.value;
    },
    get rights() {
      return e.rightsOptions.value;
    },
    get groupsList() {
      return e.groupsList.value;
    },
    get mascots() {
      return config.ADMIN_MASCOTS.value.map((m) => ({ value: m.id, name: mascotLabel(m) }));
    },
  });
  const { storeSnapshot, markAdminStoreClean, release: releaseSaving, ...saving } = createSaving(b, settings);
  const history = createHistory(b, settings);
  const engines = createEngines(b, settings);
  const mcpTools = setupAdminMcp(ctx, http);
  const mcpServers = createMcpServers(b, settings, mcpTools);
  const probes = createProbes(b, settings, engines);
  const { todayFeed, ...today } = createToday(b, shared, engines);
  const feeds: Readonly<Record<string, readonly [Feed, Shown]>> = {
    metrics: [metricsFeed, "live"],
    runs: [runsFeed, "period"],
    "tool-calls": [toolCallsFeed, "period"],
  };
  /** Keeps the figures of the page on screen up to date; `null` once the console is left. */
  function followActivity(page: string | null): void {
    const own = feeds[page ?? ""];
    if (own) follow(...own);
    else follow(page && hasDay(page) ? todayFeed : null, "today");
  }
  const { release: releasePalette, ...palette } = createPalette(b, {
    release: releaseNavigation,
    ...navigation,
  });
  const securityLog = createSecurityLog(b);
  const ax = createAx(b);

  const prometheus = setupAdminPrometheus(ctx, http);
  const hosts = setupAdminToolHosts(ctx, http);
  const secrets = createSecretsManager({
    api: createSecretsApi(http),
    scope: "instance",
    toast: ctx.showToast,
    open: (target) => navigation.goAdminPage(target),
    confirmAbandon: () =>
      ctx.openConfirm(
        t("admin:shell.secret_abandon.title"),
        t("admin:shell.secret_abandon.text"),
        true,
        t("admin:shell.secret_abandon.confirm"),
      ),
  });
  // Sign-out or another account: the list read with the previous session disappears.
  vue.watch(
    () => refs.user.value?.username ?? null,
    () => secrets.clear(),
  );

  vue.onUnmounted(() => {
    follow(null);
    releaseFolders();
    releaseLogs();
    releaseNavigation();
    releaseSaving();
    releasePalette();
  });

  const surface = {
    ...preview,
    ...navigation,
    ...palette,
    ...saving,
    ...security,
    ...server,
    activity,
    followActivity,
    openRun,
    openActivity,
    ...today,
    ...metrics,
    ...runs,
    ...toolCalls,
    ...folders,
    ...retention,
    ...logs,
    ...transfers,
    ...remoteBackup,
    ...rights,
    ...accounts,
    ...groups,
    ...compaction,
    ...engines,
    ...database,
    ...prompts,
    ...sandbox,
    ...agents,
    ...routinesAdmin,
    ...logging,
    ...identity,
    ...link,
    ...config,
    ...settings,
    ...history,
    ...probes,
    ...securityLog,
    ...ax,
    ...prometheus,
    ...mcpTools,
    ...mcpServers,
    ...hosts,
    secretsInstance: reactive(secrets),
    loadInstanceSecrets: secrets.load,
    notify: ctx.showToast,
    adminTab: e.adminTab,
    adminChangesOpen: e.adminChangesOpen,
  };
  const all: AdminLinks = {
    ...surface,
    adminDirtyCount: () => saving.adminDirtyCount.value,
    setupUnderway: () => preview.setupSteps.value !== null,
    storeSnapshot,
    markAdminStoreClean,
    execConfigPayload,
  };
  Object.assign(links, all);
  return surface;
}

export type SurfaceAdmin = ReturnType<typeof setupAdmin>;
