// SPDX-License-Identifier: MIT
/** apps/core/src/modules.ts — the core modules, one line per feature, in boot and mount order. */
import { module as chatEngine } from "./chat-engine";
import type { CoreModule } from "./core-module";
import { module as defaultRoutes } from "./familles";
import { module as adminAgents } from "./admin/routes-agents";
import { module as adminRoutines } from "./admin/routes-routines";
import { module as adminAccounts } from "./admin/routes-comptes";
import { module as adminConfig } from "./admin/routes-config";
import { module as adminExecutors } from "./admin/routes-executeurs";
import { module as adminIdentity } from "./admin/routes-identite";
import { module as adminSso } from "./admin/routes-identite-oidc";
import { module as adminImages } from "./admin/routes-images";
import { module as adminIntegrations } from "./admin/routes-integrations";
import { module as adminLlm } from "./admin/routes-llm";
import { module as adminAttachment } from "./admin/routes-rattachement";
import { module as adminSecurity } from "./admin/routes-security";
import { module as adminOverview } from "./admin/routes-view";
import { module as appearance } from "./appearance/routes";
import { module as ax } from "./memory/http-routes";
import { module as desktop, ports as desktopPorts } from "./desktop/routes";
import { module as chatCompression } from "./chat/routes-compression";
import { module as chatControl } from "./chat/routes-controle";
import { module as chat } from "./chat/routes";
import { module as chats } from "./chat/routes-chats";
import { module as accounts } from "./accounts/routes";
import { module as config } from "./accounts/http-routes";
import { module as executions } from "./executions/routes";
import { module as operations } from "./ops/http-routes";
import { module as git } from "./git/routes";
import { module as charts } from "./charts/routes";
import { module as identity } from "./identity/routes";
import { module as images } from "./images/routes";
import { module as internalJobs } from "./jobs/routes-interne";
import { module as internalToolhost } from "./relay/http-routes";
import { module as jobs } from "./jobs/routes";
import { module as tokens } from "./accounts/routes-jetons";
import { module as llm, probe as llmProbe } from "./llm/routes";
import { inProcess as mcpInProcess, module as mcp } from "./tools/mcp/routes";
import { module as memory } from "./memory/routes";
import { engine as metricsEngine, module as metrics } from "./observability/routes";
import { module as notifications } from "./notifications/routes";
import { module as oauth } from "./tools/mcp/routes-oauth";
import { module as openapi } from "./tools/routes-openapi";
import { module as tools } from "./tools/routes";
import { module as mcpBridge, wiring as mcpBridgeWiring } from "./relay/routes";
import { module as projects } from "./projects/routes";
import { module as prompts } from "./prompts/routes";
import { module as routines } from "./routines/routes";
import { module as secrets } from "./secrets/routes";
import { module as settings } from "./settings";
import { module as skills } from "./skills/routes";
import { module as usage } from "./observability/routes-usage";
import { module as voice, ports as voicePorts } from "./voice/routes";
import { module as webhooks } from "./routines/routes-webhooks";
import { module as relay } from "./relay";
import { module as accountsWork } from "./ops/tool-host-work";
import { module as events } from "./events";
import { module as journalFeed } from "./observability/journal-feed";
import { module as webPreview } from "./web-preview";

/** The order is the mount order of the route families and, within each boot stage, the wiring order: wire-only modules sit where their stage needs them. */
export const CORE_MODULES: readonly CoreModule[] = [
  defaultRoutes,
  identity,
  accounts,
  settings,
  tokens,
  oauth,
  mcpBridge,
  openapi,
  chats,
  projects,
  prompts,
  journalFeed, // wire-only, "jobs" stage: before the LLM and engine ports that log
  llm,
  mcp,
  memory,
  ax,
  skills,
  events,
  metricsEngine, // wire-only, "bus" stage: before the notifications
  relay,
  webPreview,
  notifications,
  appearance,
  charts,
  executions,
  chatControl,
  images,
  adminImages,
  chatEngine, // wire-only, "jobs" stage: after the LLM ports, before the tools
  chat,
  chatCompression,
  voice,
  desktopPorts, // wire-only: "auth" stage after the skills ports, "relay" stage before the LLM probe
  llmProbe, // wire-only, "relay" stage: after the desktop agents stop registration
  desktop,
  tools,
  voicePorts, // wire-only, "jobs" stage: after the tools
  mcpInProcess, // wire-only, "jobs" stage: after the voice port
  mcpBridgeWiring, // wire-only, "jobs" stage: last but one, after the in-process server it reaches
  accountsWork, // wire-only, "jobs" stage: last, so its stop registration comes after every other feature
  config,
  internalToolhost,
  internalJobs,
  jobs,
  git,
  secrets,
  adminAccounts,
  adminIdentity,
  adminAttachment,
  adminSso,
  adminSecurity,
  adminConfig,
  adminOverview,
  routines,
  webhooks,
  adminLlm,
  adminExecutors,
  adminAgents,
  adminRoutines,
  adminIntegrations,
  usage,
  metrics,
  operations,
];
