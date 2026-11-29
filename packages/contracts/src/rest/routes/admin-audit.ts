// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-audit.ts — REST route contracts of the admin-audit domain. */
import * as adminAudit from "../admin-audit";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("admin-audit", "GET", "/api/admin/audit/status", adminAudit.schemaEtatJournal),
  c("admin-audit", "POST", "/api/admin/audit/test", adminAudit.schemaTestJournal),
  c("admin-audit", "GET", "/api/admin/audit/events", adminAudit.schemaPageJournal),
  c(
    "admin-audit",
    "POST",
    "/api/admin/audit/verify",
    adminAudit.schemaVerificationJournal,
    adminAudit.schemaCorpsVerificationJournal,
  ),
  c("admin-audit", "GET", "/api/admin/audit/settings", adminAudit.schemaReglagesJournal),
  c(
    "admin-audit",
    "PUT",
    "/api/admin/audit/settings",
    adminAudit.schemaReglagesJournal,
    adminAudit.schemaCorpsReglagesJournal,
  ),
];
