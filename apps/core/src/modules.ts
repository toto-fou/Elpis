// SPDX-License-Identifier: MIT
/** apps/core/src/modules.ts — the core modules, one line per feature, in boot and mount order. */
import { module as chatEngine } from "./chat-engine";
import type { CoreModule } from "./core-module";
import { module as defaultRoutes } from "./familles";
import { module as adminAgents } from "./familles/admin-agents";
import { module as adminAccounts } from "./familles/admin-comptes";
import { module as adminConfig } from "./familles/admin-config";
import { module as adminExecutors } from "./familles/admin-executeurs";
import { module as adminIdentity } from "./familles/admin-identite";
import { module as adminSso } from "./familles/admin-identite-oidc";
import { module as adminImages } from "./familles/admin-images";
import { module as adminIntegrations } from "./familles/admin-integrations";
import { module as adminLlm } from "./familles/admin-llm";
import { module as adminRag } from "./familles/admin-rag";
import { module as adminAttachment } from "./familles/admin-rattachement";
import { module as adminSecurity } from "./familles/admin-securite";
import { module as adminOverview } from "./familles/admin-vue";
import { module as appearance } from "./familles/apparence";
import { module as ax } from "./familles/ax";
import { module as desktop, ports as desktopPorts } from "./familles/bureau";
import { module as chatCompression } from "./familles/chat-compression";
import { module as chatControl } from "./familles/chat-controle";
import { module as chat } from "./familles/chat";
import { module as chats } from "./familles/chats";
import { module as accounts } from "./familles/comptes";
import { module as config } from "./familles/config";
import { module as events } from "./familles/evenements";
import { module as executions } from "./familles/executions";
import { module as operations } from "./familles/exploitation";
import { module as git } from "./familles/git";
import { module as charts } from "./familles/graphiques";
import { module as identity } from "./familles/identite";
import { module as images } from "./familles/images";
import { module as internalJobs } from "./familles/interne-jobs";
import { module as internalToolhost } from "./familles/interne-toolhost";
import { module as jobs } from "./familles/jobs";
import { module as tokens } from "./familles/jetons";
import { module as llm } from "./familles/llm";
import { inProcess as mcpInProcess, module as mcp } from "./familles/mcp";
import { module as memory } from "./familles/memoire";
import { engine as metricsEngine, module as metrics } from "./familles/metriques";
import { module as notifications } from "./familles/notifications";
import { module as oauth } from "./familles/oauth";
import { module as openapi } from "./familles/openapi";
import { module as tools } from "./familles/outils";
import { module as mcpBridge } from "./familles/pont-mcp";
import { module as prompts } from "./familles/prompts";
import { indexing as ragIndexing, module as rag } from "./familles/rag";
import { module as relay } from "./familles/relais";
import { module as routines } from "./familles/routines";
import { module as secrets } from "./familles/secrets";
import { module as skills } from "./familles/skills";
import { module as usage } from "./familles/usage";
import { module as voice, ports as voicePorts } from "./familles/voix";
import { module as webhooks } from "./familles/webhooks";
import { module as journalFeed } from "./observabilite/journal-feed";

/** The order is the mount order of the route families and, within each boot stage, the wiring order: wire-only modules sit where their stage needs them. */
export const CORE_MODULES: readonly CoreModule[] = [
  defaultRoutes,
  identity,
  accounts,
  tokens,
  oauth,
  mcpBridge,
  openapi,
  chats,
  prompts,
  journalFeed,
  llm,
  mcp,
  memory,
  ax,
  skills,
  events,
  metricsEngine,
  relay,
  notifications,
  appearance,
  charts,
  executions,
  chatControl,
  images,
  adminImages,
  chatEngine,
  chat,
  chatCompression,
  voice,
  ragIndexing,
  rag,
  desktopPorts,
  desktop,
  tools,
  voicePorts,
  mcpInProcess,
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
  adminIntegrations,
  adminRag,
  usage,
  metrics,
  operations,
];
