// SPDX-License-Identifier: MIT
/** apps/core/src/modules-main.ts — the features of the chat process, one line each, in boot and mount order; the console's list is `modules-admin.ts`. */
import { module as chatEngine } from "./chat-engine";
import type { CoreModule } from "./core-module";
import { module as defaultRoutes } from "./familles";
import { module as accounts } from "./accounts/routes";
import { module as tokens } from "./accounts/routes-jetons";
import { module as appearance } from "./appearance/routes";
import { module as charts } from "./charts/routes";
import { module as chat } from "./chat/routes";
import { module as chats } from "./chat/routes-chats";
import { module as chatApproval } from "./chat/routes-approval";
import { module as chatCompression } from "./chat/routes-compression";
import { module as chatControl } from "./chat/routes-controle";
import { module as desktop } from "./desktop/routes";
import { module as events } from "./events";
import { module as chatLive } from "./executions/live";
import { module as executions } from "./executions/routes";
import { module as git } from "./git/routes";
import { module as ssoDiscovery } from "./identity/oidc/rechauffement";
import { module as identity } from "./identity/routes";
import { module as images } from "./images/routes";
import { module as jobs } from "./jobs/routes";
import { module as internalJobs } from "./jobs/routes-interne";
import { module as llmPorts } from "./llm/branchement";
import { module as llm, probe as llmProbe } from "./llm/routes";
import { module as ax } from "./memory/http-routes";
import { module as memory } from "./memory/routes";
import { module as notifications } from "./notifications/routes";
import { module as observabilityPorts } from "./observability/branchements";
import { module as metricsEngine } from "./observability/engine";
import { module as journalFeed } from "./observability/journal-feed";
import { module as usage } from "./observability/routes-usage";
import { module as backgroundOperations } from "./ops/background";
import { module as sessionPurge } from "./ops/purge-revocations";
import { module as internalRestart } from "./ops/restart-routes";
import { module as accountsWork } from "./ops/tool-host-work";
import { module as projects } from "./projects/routes";
import { module as prompts } from "./prompts/routes";
import { module as relay } from "./relay";
import { module as internalToolhost } from "./relay/http-routes";
import { module as mcpBridge, wiring as mcpBridgeWiring } from "./relay/routes";
import { module as routines } from "./routines/routes";
import { module as webhooks } from "./routines/routes-webhooks";
import { module as mcpVault } from "./secrets/mcp";
import { module as secrets } from "./secrets/routes";
import { module as settings } from "./settings";
import { module as skillsAccounts } from "./skills/ports";
import { module as skills } from "./skills/routes";
import { module as toolCategories } from "./tools/categories";
import { module as mcpLibrary } from "./tools/mcp/library";
import { inProcess as mcpInProcess, module as mcp } from "./tools/mcp/routes";
import { module as oauth } from "./tools/mcp/routes-oauth";
import { module as tools } from "./tools/routes";
import { module as openapi } from "./tools/routes-openapi";
import { module as voice } from "./voice/routes";
import { module as webPreview } from "./web-preview";

/** The order is the mount order of the route families and, within each boot stage, the wiring order: wire-only modules sit where their stage needs them. */
export const MODULES: readonly CoreModule[] = [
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
  llmPorts,
  llm,
  mcpVault,
  mcp,
  mcpLibrary,
  memory,
  ax,
  skillsAccounts,
  skills,
  events,
  metricsEngine, // wire-only, "bus" stage: before the notifications
  relay,
  webPreview,
  notifications,
  appearance,
  charts,
  executions,
  chatLive,
  chatControl,
  chatApproval,
  images,
  chatEngine, // wire-only, "jobs" stage: after the LLM ports, before the tools
  observabilityPorts, // wire-only, "jobs" stage: after the chat engine, whose run scope it replaces
  chat,
  chatCompression,
  voice,
  desktop, // "auth" stage after the skills accounts, "relay" stage before the LLM probe
  llmProbe, // wire-only, "relay" stage: after the desktop agents stop registration
  toolCategories,
  tools,
  mcpInProcess, // wire-only, "jobs" stage: after the tools
  mcpBridgeWiring, // wire-only, "jobs" stage: after the in-process server it reaches
  accountsWork, // wire-only, "jobs" stage: its stop registration comes after every other feature
  internalToolhost,
  internalJobs,
  jobs, // "bus" stage: last, after the notifications
  git,
  secrets,
  sessionPurge,
  ssoDiscovery,
  routines,
  webhooks,
  usage,
  internalRestart,
  backgroundOperations,
];
