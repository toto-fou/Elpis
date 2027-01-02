// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routes/admin-metrics.ts — REST route contracts of the admin-metrics domain. */
import * as metrics from "../admin-metrics";
import { contracts } from "../contrat";

export const routes = contracts("admin-metrics", {
  "GET /api/admin/metrics/series": metrics.metricsSeriesSchema,
  "GET /api/admin/metrics/split": metrics.metricsSplitSchema,
  "GET /api/admin/metrics/durations": metrics.metricsDurationsSchema,
  "GET /api/admin/metrics/live": metrics.metricsLiveSchema,
  "GET /api/admin/metrics/scrape-token": metrics.scrapeTokenSchema,
  "POST /api/admin/metrics/scrape-token": [metrics.scrapeTokenSchema, metrics.scrapeTokenBodySchema],
  "POST /api/admin/metrics/purge": [metrics.metricsPurgeSchema, metrics.metricsPurgeBodySchema],
});
