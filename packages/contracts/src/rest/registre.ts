// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/registre.ts — registry of the REST routes under contract: method, path, expected body, success response. */
export type { ContratRoute, Methode } from "./contrat";
import { contractLookup } from "./contrat";
import type { ContratRoute } from "./contrat";

import { routes as usage } from "./routes/usage";
import { routes as apercuBac } from "./routes/apercu-bac";
import { routes as git } from "./routes/git";
import { routes as jetons } from "./routes/jetons";
import { routes as adminMetrics } from "./routes/admin-metrics";
import { routes as adminFolders } from "./routes/admin-folders";
import { routes as adminHistory } from "./routes/admin-history";
import { routes as session } from "./routes/session";
import { routes as chats } from "./routes/chats";
import { routes as projects } from "./routes/projects";
import { routes as jobs } from "./routes/jobs";
import { routes as runs } from "./routes/runs";
import { routes as reglages } from "./routes/reglages";
import { routes as config } from "./routes/config";
import { routes as apparence } from "./routes/apparence";
import { routes as notifications } from "./routes/notifications";
import { routes as prompts } from "./routes/prompts";
import { routes as memoire } from "./routes/memoire";
import { routes as skills } from "./routes/skills";
import { routes as secrets } from "./routes/secrets";
import { routes as adminSecrets } from "./routes/admin-secrets";
import { routes as mcp } from "./routes/mcp";
import { routes as llm } from "./routes/llm";
import { routes as adminConfig } from "./routes/admin-config";
import { routes as adminOverview } from "./routes/admin-overview";
import { routes as adminComptes } from "./routes/admin-comptes";
import { routes as adminRights } from "./routes/admin-rights";
import { routes as adminSecurite } from "./routes/admin-securite";
import { routes as adminAudit } from "./routes/admin-audit";
import { routes as adminIdentite } from "./routes/admin-identite";
import { routes as adminRattachement } from "./routes/admin-rattachement";
import { routes as adminRuns } from "./routes/admin-runs";
import { routes as adminCycle } from "./routes/admin-cycle";
import { routes as adminSkins } from "./routes/admin-skins";
import { routes as adminBase } from "./routes/admin-base";
import { routes as adminLlm } from "./routes/admin-llm";
import { routes as adminImages } from "./routes/admin-images";
import { routes as adminIntegrations } from "./routes/admin-integrations";
import { routes as adminExecuteurs } from "./routes/admin-executeurs";
import { routes as adminAgents } from "./routes/admin-agents";
import { routes as adminRoutines } from "./routes/admin-routines";
import { routes as adminSauvegarde } from "./routes/admin-sauvegarde";
import { routes as ax } from "./routes/ax";
import { routes as webhooks } from "./routes/webhooks";
import { routes as desktop } from "./routes/desktop";
import { routes as routines } from "./routes/routines";
import { routes as images } from "./routes/images";
import { routes as voix } from "./routes/voix";

/** Domain lists in assembly order: `contratDe` keeps a fixed path ahead of a parameterised one, ties go to the first listed. */
export const CONTRATS_REST: readonly ContratRoute[] = [
  usage,
  apercuBac,
  git,
  jetons,
  adminMetrics,
  adminFolders,
  adminHistory,
  session,
  chats,
  projects,
  jobs,
  runs,
  reglages,
  config,
  apparence,
  notifications,
  prompts,
  memoire,
  skills,
  secrets,
  adminSecrets,
  mcp,
  llm,
  adminConfig,
  adminOverview,
  adminComptes,
  adminRights,
  adminSecurite,
  adminAudit,
  adminIdentite,
  adminRattachement,
  adminRuns,
  adminCycle,
  adminSkins,
  adminBase,
  adminLlm,
  adminImages,
  adminIntegrations,
  adminExecuteurs,
  adminAgents,
  adminRoutines,
  adminSauvegarde,
  ax,
  webhooks,
  desktop,
  routines,
  images,
  voix,
].flatMap((routes) => routes);

/** Contract of a concrete request of the core. */
export const contratDe = contractLookup(CONTRATS_REST);
