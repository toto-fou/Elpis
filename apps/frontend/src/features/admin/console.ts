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

  const { storeSnapshot, markAdminStoreClean, release: releaseSaving, ...saving } = createSaving(b);
  const { release: releaseNavigation, ...navigation } = createNavigation(b);
  const security = createSecurity(b);
  const server = createServer(b);
  const preview = createOverview(b);
  const { release: releaseMetrics, ...metrics } = createMetrics(b);
  const { release: releaseLogs, ...logs } = createLogs(b);
  const transfers = createTransfers(b);
  const accounts = createAccounts(b);
  const inference = createInference(b);
  const data = createData(b);
  const prompts = createPrompts(b);
  const { execConfigPayload, ...sandbox } = createSandboxAdmin(b);
  const agents = createAgentsAdmin(b);
  const routinesAdmin = createRoutinesAdmin(b);
  const logging = createLogging(b);
  const identity = createIdentity(b);
  const link = createAccountLinking(b, identity);
  const config = createConfig(b);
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

  const surface = {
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
  const all: AdminLinks = {
    ...surface,
    adminDirtyCount: () => saving.adminDirtyCount.value,
    storeSnapshot,
    markAdminStoreClean,
    execConfigPayload,
  };
  Object.assign(links, all);
  return surface;
}

export type SurfaceAdmin = ReturnType<typeof setupAdmin>;
