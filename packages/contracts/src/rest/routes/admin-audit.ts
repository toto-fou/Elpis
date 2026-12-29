// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-audit.ts — REST route contracts of the admin-audit domain. */
import * as adminAudit from "../admin-audit";
import { contracts } from "../contrat";

export const routes = contracts("admin-audit", {
  "GET /api/admin/audit/status": adminAudit.schemaEtatJournal,
  "POST /api/admin/audit/test": adminAudit.schemaTestJournal,
  "GET /api/admin/audit/events": adminAudit.schemaPageJournal,
  "POST /api/admin/audit/verify": [
    adminAudit.schemaVerificationJournal,
    adminAudit.schemaCorpsVerificationJournal,
  ],
  "GET /api/admin/audit/settings": adminAudit.schemaReglagesJournal,
  "PUT /api/admin/audit/settings": [adminAudit.schemaReglagesJournal, adminAudit.schemaCorpsReglagesJournal],
});
