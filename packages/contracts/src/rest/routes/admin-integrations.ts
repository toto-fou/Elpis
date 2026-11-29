// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-integrations.ts — REST route contracts of the admin-integrations domain. */
import * as adminIntegrations from "../admin-integrations";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c(
    "admin-integrations",
    "POST",
    "/api/admin/rag-service/test",
    adminIntegrations.schemaReponseEssaiRag,
    adminIntegrations.schemaCorpsEssaiRag,
  ),
  c(
    "admin-integrations",
    "POST",
    "/api/admin/voice/test",
    adminIntegrations.schemaReponseEssaiVoix,
    adminIntegrations.schemaCorpsEssaiVoix,
  ),
  c(
    "admin-integrations",
    "POST",
    "/api/admin/voice/models",
    adminIntegrations.schemaReponseModelesVoix,
    adminIntegrations.schemaCorpsModelesVoix,
  ),
  c("admin-integrations", "GET", "/api/admin/system-prompts", adminIntegrations.schemaReponsePromptsSysteme),
  c(
    "admin-integrations",
    "GET",
    "/api/admin/system-prompts/_template",
    adminIntegrations.schemaReponsePromptSysteme,
  ),
  c(
    "admin-integrations",
    "GET",
    "/api/admin/system-prompts/_preview",
    adminIntegrations.schemaReponseApercuPrompt,
  ),
  c(
    "admin-integrations",
    "GET",
    "/api/admin/system-prompts/:category",
    adminIntegrations.schemaReponsePromptSysteme,
  ),
  c(
    "admin-integrations",
    "PUT",
    "/api/admin/system-prompts/:category",
    adminIntegrations.schemaReponseEcriturePromptSysteme,
    adminIntegrations.schemaCorpsPromptSysteme,
  ),
  c(
    "admin-integrations",
    "DELETE",
    "/api/admin/system-prompts/:category",
    adminIntegrations.schemaReponseRetourPromptSysteme,
  ),
  c("admin-integrations", "GET", "/api/admin/mcp/manifest", adminIntegrations.schemaReponseManifesteAdmin),
  c(
    "admin-integrations",
    "GET",
    "/api/admin/mcp/manifest/export",
    adminIntegrations.schemaReponseExportManifeste,
  ),
  c(
    "admin-integrations",
    "POST",
    "/api/admin/mcp/manifest/reload",
    adminIntegrations.schemaReponseRechargementManifeste,
  ),
];
