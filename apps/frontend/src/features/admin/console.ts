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
import { createConfig } from "./config";
import { createData } from "./data";
import { createSaving } from "./saving";
import { createAdminState } from "./state";
import type { BaseAdmin, AdminLinks } from "./state";
import { setupAdminToolHosts } from "./tool-hosts";
import { createInference } from "./inference";
import { createSecurityLog } from "./security-log";
import { createIdentity } from "./identity";
import { createAccountLinking } from "./account-linking";
import { createLogging } from "./logging";
import { createLogs } from "./logs";
import { createMetrics } from "./metrics";
import { createNavigation } from "./navigation";
import { createObservability } from "./observability";
import { setupAdminMcp } from "./mcp-tools";
import { createPalette } from "./palette";
import { setupAdminPrometheus } from "./prometheus";
import { createPrompts } from "./prompts";
import { NAV_ADMIN } from "./registry";
import { createSandboxAdmin } from "./sandbox";
import { createSecurity } from "./security";
import { createServer } from "./server";
import { createTransfers } from "./transfers";
import type { CtxAdmin, RefsAdmin, VueApi } from "./types";
import { t } from "../../platform/i18n";

/** Typed confirmation (irreversible); falls back to the simple confirmation if the host does not provide it. */
function withConfirmationInput(ctx: CtxAdmin): CtxAdmin {
  if (ctx.openTypedConfirm) return ctx;
  return Object.create(ctx, {
    openTypedConfirm: {
      value: (title: string, text: string, _word: string, label: string): Promise<boolean> =>
        ctx.openConfirm(title, text, true, label),
    },
  }) as CtxAdmin;
}

export function setupAdmin(vue: VueApi, refs: RefsAdmin, ctxHote: CtxAdmin, http: HttpClient) {
  const ctx = withConfirmationInput(ctxHote);
  const e = createAdminState(vue);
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

  const { storeSnapshot, markAdminStoreClean, release: releaseSaving, ...saving } = createSaving(b);
  Object.assign(links, {
    adminConfirmLeave: saving.adminConfirmLeave,
    adminDirtyCount: () => saving.adminDirtyCount.value,
    adminChangeLabel: saving.adminChangeLabel,
    storeSnapshot,
    markAdminStoreClean,
  });
  const { release: releaseNavigation, ...navigation } = createNavigation(b);
  Object.assign(links, { goAdminPage: navigation.goAdminPage, focusAdminTitle: navigation.focusAdminTitle });
  const security = createSecurity(b);
  Object.assign(links, {
    revokeAllSessions: security.revokeAllSessions,
    loadSecurityOverview: security.loadSecurityOverview,
    loadHttpsStatus: security.loadHttpsStatus,
  });
  const server = createServer(b);
  links.restartServer = server.restartServer;
  const preview = createOverview(b);
  Object.assign(links, {
    loadOverview: preview.loadOverview,
    overviewShortcut: preview.overviewShortcut,
    loadRestartStatus: preview.loadRestartStatus,
  });
  const { release: releaseMetrics, ...metrics } = createMetrics(b);
  Object.assign(links, {
    loadAdminStats: metrics.loadAdminStats,
    destroyAllCharts: metrics.destroyAllCharts,
  });
  const { release: releaseLogs, ...logs } = createLogs(b);
  links.loadRecentLogs = logs.loadRecentLogs;
  const transfers = createTransfers(b);
  Object.assign(links, {
    downloadBackup: transfers.downloadBackup,
    downloadWithModal: transfers.downloadWithModal,
  });
  const accounts = createAccounts(b);
  Object.assign(links, {
    loadUsers: accounts.loadUsers,
    loadAdmLlmAccessOptions: accounts.loadAdmLlmAccessOptions,
  });
  const inference = createInference(b);
  Object.assign(links, {
    loadCompressionCfg: inference.loadCompressionCfg,
    saveCompressionCfg: inference.saveCompressionCfg,
    loadAdminLlmConnectors: inference.loadAdminLlmConnectors,
    loadEngineReport: inference.loadEngineReport,
    saveAdmAllowed: inference.saveAdmAllowed,
    onEngineSelect: inference.onEngineSelect,
  });
  const data = createData(b);
  Object.assign(links, {
    loadVoiceModels: data.loadVoiceModels,
    loadImageModels: data.loadImageModels,
  });
  const prompts = createPrompts(b);
  Object.assign(links, { savePrompt: prompts.savePrompt, reloadPrompt: prompts.reloadPrompt });
  const { execConfigPayload, ...sandbox } = createSandboxAdmin(b);
  Object.assign(links, {
    loadExecConfig: sandbox.loadExecConfig,
    saveExecConfig: sandbox.saveExecConfig,
    execConfigPayload,
  });
  const agents = createAgentsAdmin(b);
  Object.assign(links, {
    loadAgentsConfig: agents.loadAgentsConfig,
    saveAgentsConfig: agents.saveAgentsConfig,
  });
  const routinesAdmin = createRoutinesAdmin(b);
  Object.assign(links, {
    loadRoutinesConfig: routinesAdmin.loadRoutinesConfig,
    saveRoutinesConfig: routinesAdmin.saveRoutinesConfig,
  });
  const logging = createLogging(b);
  Object.assign(links, {
    loadAuditStatus: logging.loadAuditStatus,
    saveAuditSettings: logging.saveAuditSettings,
  });
  const identity = createIdentity(b);
  const link = createAccountLinking(b, identity);
  const config = createConfig(b);
  Object.assign(links, { loadAdminConfig: config.loadAdminConfig, saveConfigStore: config.saveConfigStore });
  const { release: releasePalette, ...palette } = createPalette(b, {
    release: releaseNavigation,
    ...navigation,
  });
  const observabilite = createObservability(b);
  const securityLog = createSecurityLog(b);
  const ax = createAx(b);

  const prometheus = setupAdminPrometheus(ctx, http);
  const mcpTools = setupAdminMcp(ctx, http);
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
    releaseMetrics();
    releaseLogs();
    releaseNavigation();
    releaseSaving();
    releasePalette();
  });

  return {
    ...preview,
    ...navigation,
    ...palette,
    ...saving,
    ...security,
    ...server,
    ...metrics,
    ...logs,
    ...transfers,
    ...accounts,
    ...inference,
    ...data,
    ...prompts,
    ...sandbox,
    ...agents,
    ...routinesAdmin,
    ...logging,
    ...identity,
    ...link,
    ...config,
    ...observabilite,
    ...securityLog,
    ...ax,
    ...prometheus,
    ...mcpTools,
    ...hosts,
    secretsInstance: reactive(secrets),
    loadInstanceSecrets: secrets.load,
    adminTab: e.adminTab,
    adminMeOpen: e.adminMeOpen,
    adminChangesOpen: e.adminChangesOpen,
    dashMenu: e.dashMenu,
  };
}

export type SurfaceAdmin = ReturnType<typeof setupAdmin>;
