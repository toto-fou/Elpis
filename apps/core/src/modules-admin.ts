// SPDX-License-Identifier: MIT
/** apps/core/src/modules-admin.ts — the features of the console process, one line each, in boot and mount order; the chat's list is `modules-main.ts`. */
import type { CoreModule } from "./core-module";
import { module as defaultRoutes } from "./familles";
import { module as accounts } from "./accounts/routes";
import { module as adminAgents } from "./admin/routes-agents";
import { module as adminAudit } from "./admin/routes-audit";
import { module as adminDatabase } from "./admin/routes-base";
import { module as adminAccounts } from "./admin/routes-comptes";
import { module as adminConfig } from "./admin/routes-config";
import { module as adminCycle } from "./admin/routes-cycle";
import { module as adminExecutors } from "./admin/routes-executeurs";
import { module as adminFolders } from "./admin/routes-folders";
import { module as adminHistory } from "./admin/routes-history";
import { module as adminIdentity } from "./admin/routes-identite";
import { module as adminSso } from "./admin/routes-identite-oidc";
import { module as adminImages } from "./admin/routes-images";
import { module as adminIntegrations } from "./admin/routes-integrations";
import { module as adminLlm } from "./admin/routes-llm";
import { module as adminAttachment } from "./admin/routes-rattachement";
import { module as adminRights } from "./admin/routes-rights";
import { module as adminRoutines } from "./admin/routes-routines";
import { module as adminRuns } from "./admin/routes-runs";
import { module as adminBackup } from "./admin/routes-sauvegarde";
import { module as adminSecurity } from "./admin/routes-security";
import { module as adminSkins } from "./admin/routes-skins";
import { module as adminOverview } from "./admin/routes-view";
import { module as appearance } from "./appearance/routes";
import { module as events } from "./events";
import { module as ssoDiscovery } from "./identity/oidc/rechauffement";
import { module as identity } from "./identity/routes";
import { module as llmPorts } from "./llm/branchement";
import { module as ax } from "./memory/http-routes";
import { module as observabilityPorts } from "./observability/branchements";
import { module as metricsEngine } from "./observability/engine";
import { module as journalFeed } from "./observability/journal-feed";
import { module as metricsFigures } from "./observability/metrics-routes";
import { module as metrics } from "./observability/routes";
import { module as internalRestart } from "./ops/restart-routes";
import { module as accountsWork } from "./ops/tool-host-work";
import { module as mcpVault } from "./secrets/mcp";
import { module as secrets } from "./secrets/routes";
import { module as settings } from "./settings";
import { module as skillsAccounts } from "./skills/ports";
import { module as toolCategories } from "./tools/categories";
import { module as mcpLibrary } from "./tools/mcp/library";

/** The order is the mount order of the route families and, within each boot stage, the wiring order. */
export const MODULES: readonly CoreModule[] = [
  defaultRoutes,
  identity,
  accounts,
  settings,
  journalFeed, // wire-only, "jobs" stage: before the LLM ports that log
  llmPorts,
  mcpVault,
  mcpLibrary,
  ax,
  skillsAccounts,
  events,
  metricsEngine,
  appearance,
  adminImages,
  observabilityPorts,
  toolCategories,
  accountsWork,
  secrets,
  adminAccounts,
  adminRights,
  adminIdentity,
  adminAttachment,
  adminSso,
  ssoDiscovery,
  adminSecurity,
  adminConfig,
  adminOverview,
  adminLlm,
  adminExecutors,
  adminAgents,
  adminRoutines,
  adminIntegrations,
  metrics,
  metricsFigures,
  internalRestart,
  adminCycle,
  adminSkins,
  adminAudit,
  adminRuns,
  adminFolders,
  adminHistory,
  adminBackup,
  adminDatabase,
];
