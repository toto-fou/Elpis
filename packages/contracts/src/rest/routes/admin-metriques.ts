// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-metriques.ts — REST route contracts of the admin-metriques domain. */
import * as adminMetriques from "../admin-metriques";
import { contracts } from "../contrat";

export const routes = contracts("admin-metriques", {
  "GET /api/admin/stats-dynamic": adminMetriques.schemaReponseStatsDynamique,
  "GET /api/admin/metrics/scrape-token": adminMetriques.schemaReponseJetonScrape,
  "POST /api/admin/metrics/scrape-token": [
    adminMetriques.schemaReponseJetonScrape,
    adminMetriques.schemaCorpsJetonScrape,
  ],
  "POST /api/admin/metrics/purge": [
    adminMetriques.schemaReponsePurgeMetriques,
    adminMetriques.schemaCorpsPurgeMetriques,
  ],
  "GET /api/admin/observability/tool-failures": adminMetriques.schemaReponseErreursOutils,
  "GET /api/admin/observability/tool-summary": adminMetriques.schemaReponseSyntheseOutils,
  "GET /api/admin/observability/audit-recent": adminMetriques.schemaReponseAuditRecent,
});
