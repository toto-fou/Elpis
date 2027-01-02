// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/retention.ts — console › Data › Retention: rows the metrics are computed from, exported as they are or deleted. */
import { metricsPurgeSchema } from "@elpis/contracts";

import { formatList, formatNumber } from "../../platform/format";
import { t } from "../../platform/i18n";
import { reportReadFailure, send } from "./failure";
import type { BaseAdmin } from "./state";

const PATH = "/api/admin/metrics/purge";
const TABLES = {
  usage_events: "admin:maintenance.rows.usage",
  metric_events: "admin:maintenance.rows.counters",
  tool_call_metrics: "admin:maintenance.rows.tool_calls",
} as const;
type MetricsTable = keyof typeof TABLES;
/** Days an export goes back. */
const EXPORT_DAYS = 30;

const rowsText = (table: MetricsTable, n: number): string =>
  t(TABLES[table], { count: n, n: formatNumber(n) });

export function createRetention(b: BaseAdmin) {
  const { http, ctx, links } = b;
  const targets = Object.keys(TABLES) as MetricsTable[];

  /** The rows are counted first: what is confirmed is what will be deleted. */
  async function resetMetrics(): Promise<void> {
    const counted = await http.post(PATH, { targets, dry_run: true }, metricsPurgeSchema);
    if (counted.type !== "ok") {
      reportReadFailure(ctx, counted, t("admin:maintenance.reset.unavailable"));
      return;
    }
    const found = targets.flatMap((table) => {
      const n = counted.value.rows[table] ?? 0;
      return n ? [rowsText(table, n)] : [];
    });
    if (!found.length) return ctx.showToast(t("admin:maintenance.reset.nothing"));
    const confirmed = await ctx.openTypedConfirm(
      t("admin:maintenance.reset.title"),
      t("admin:maintenance.reset.text", { rows: formatList(found) }),
      t("admin:maintenance.reset.word"),
      t("common:actions.delete"),
    );
    if (!confirmed) return;
    const done = await send(b, "POST", PATH, "admin:maintenance.reset.failed", {
      json: { targets, dry_run: false },
      schema: metricsPurgeSchema,
      unconfirmed: "admin:maintenance.reset.unconfirmed",
    });
    if (done) ctx.showToast(t("admin:maintenance.reset.done"), "success");
  }

  const exportRows = (table: "usage_events" | "metric_events"): Promise<void> =>
    links.downloadWithModal(
      `/api/admin/export-metrics?target=${table}&days=${EXPORT_DAYS}`,
      t("admin:transfers.metrics_export"),
      `${table}.csv`,
    );

  return { resetMetrics, exportRows };
}
