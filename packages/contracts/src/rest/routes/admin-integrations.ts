// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-integrations.ts — REST route contracts of the admin-integrations domain. */
import * as adminIntegrations from "../admin-integrations";
import { contracts } from "../contrat";

export const routes = contracts("admin-integrations", {
  "POST /api/admin/voice/test": [
    adminIntegrations.schemaReponseEssaiVoix,
    adminIntegrations.schemaCorpsEssaiVoix,
  ],
  "POST /api/admin/voice/models": [
    adminIntegrations.schemaReponseModelesVoix,
    adminIntegrations.schemaCorpsModelesVoix,
  ],
  "GET /api/admin/system-prompts": adminIntegrations.schemaReponsePromptsSysteme,
  "GET /api/admin/system-prompts/_template": adminIntegrations.schemaReponsePromptSysteme,
  "GET /api/admin/system-prompts/_preview": adminIntegrations.schemaReponseApercuPrompt,
  "GET /api/admin/system-prompts/:category": adminIntegrations.schemaReponsePromptSysteme,
  "PUT /api/admin/system-prompts/:category": [
    adminIntegrations.schemaReponseEcriturePromptSysteme,
    adminIntegrations.schemaCorpsPromptSysteme,
  ],
  "DELETE /api/admin/system-prompts/:category": adminIntegrations.schemaReponseRetourPromptSysteme,
  "GET /api/admin/mcp/manifest": adminIntegrations.schemaReponseManifesteAdmin,
  "GET /api/admin/mcp/manifest/export": adminIntegrations.schemaReponseExportManifeste,
  "POST /api/admin/mcp/manifest/reload": adminIntegrations.schemaReponseRechargementManifeste,
});
