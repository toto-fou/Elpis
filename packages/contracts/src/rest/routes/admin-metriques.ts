// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-metriques.ts — REST route contracts of the admin-metriques domain. */
import * as adminMetriques from "../admin-metriques";
import { c } from "../contrat";
import type { ContratRoute } from "../contrat";

export const routes: readonly ContratRoute[] = [
  c("admin-metriques", "GET", "/api/admin/stats-dynamic", adminMetriques.schemaReponseStatsDynamique),
  c("admin-metriques", "GET", "/api/admin/metrics/scrape-token", adminMetriques.schemaReponseJetonScrape),
  c(
    "admin-metriques",
    "POST",
    "/api/admin/metrics/scrape-token",
    adminMetriques.schemaReponseJetonScrape,
    adminMetriques.schemaCorpsJetonScrape,
  ),
  c(
    "admin-metriques",
    "POST",
    "/api/admin/metrics/purge",
    adminMetriques.schemaReponsePurgeMetriques,
    adminMetriques.schemaCorpsPurgeMetriques,
  ),
  c("admin-metriques", "GET", "/api/admin/report/daily", adminMetriques.schemaRapportQuotidien),
  c("admin-metriques", "GET", "/api/admin/report/daily/list", adminMetriques.schemaReponseHistoriqueRapports),
  c(
    "admin-metriques",
    "POST",
    "/api/admin/report/daily/generate",
    adminMetriques.schemaReponseGenerationRapport,
  ),
  c("admin-metriques", "GET", "/api/admin/report/daily/auto", adminMetriques.schemaReponseRapportAuto),
  c(
    "admin-metriques",
    "POST",
    "/api/admin/report/daily/auto",
    adminMetriques.schemaReponseRapportAutoEcrit,
    adminMetriques.schemaCorpsRapportAuto,
  ),
  c(
    "admin-metriques",
    "GET",
    "/api/admin/observability/tool-failures",
    adminMetriques.schemaReponseErreursOutils,
  ),
  c(
    "admin-metriques",
    "GET",
    "/api/admin/observability/tool-summary",
    adminMetriques.schemaReponseSyntheseOutils,
  ),
  c(
    "admin-metriques",
    "GET",
    "/api/admin/observability/audit-recent",
    adminMetriques.schemaReponseAuditRecent,
  ),
];
