// SPDX-License-Identifier: MIT
/** apps/core/src/observability/providers/outils.ts — widgets of the tool calls: error rate, volume, latency, failures. */
import { fixedText, nowSeconds } from "@elpis/common";
import { jsonGet } from "@elpis/db";

import { journal } from "../../journal";
import { t } from "../../language";
import { storedAmount, storedCount, storedLabel } from "../figures-schema";
import { fournisseur, SCOPE_HOURS_CHOICES, tightScopeLabel, tile } from "./base";
import type { ContexteMetriques, Fournisseur } from "./base";

const log = journal("metrics");

/** The period of the figures: the first known one that holds `hours`. */
function scopeLabelOutils(hours: number): string {
  return tightScopeLabel(SCOPE_HOURS_CHOICES.find((h) => hours <= h) ?? hours);
}

/** `_read_scope_hours` : la fenêtre passée telle quelle (sans liste blanche), 24 h à défaut. */
function readScopeHours(override: number | null | undefined): number {
  return override !== null && override !== undefined && Number.isFinite(override) ? Math.trunc(override) : 24;
}

function couleurTaux(taux: number): string {
  if (taux >= 30) return "#DC2626";
  if (taux >= 10) return "#F59E0B";
  if (taux >= 3) return "#FACC15";
  return "#10B981";
}

function couleurDuree(ms: number): string {
  if (ms >= 5000) return "#DC2626";
  if (ms >= 1000) return "#F59E0B";
  if (ms >= 200) return "#FACC15";
  return "#10B981";
}

/** Rows of a query over the period; a query that fails is logged and leaves the widget empty. */
async function periodRows(
  c: ContexteMetriques,
  widget: string,
  hours: number,
  sql: string,
): Promise<unknown[][]> {
  try {
    return await c.base.valeurs(sql, [nowSeconds() - hours * 3600]);
  } catch (e) {
    log.warn(`[v17/${widget}] query failed: ${e instanceof Error ? e.message : String(e)}`);
    return [];
  }
}

/** Widgets of this file, in the registration order of the registry. */
export function fournisseursOutils(): Fournisseur[] {
  return [
    fournisseur({
      id: "tool_error_rate",
      title: "server:metrics.title.tool_error_rate",
      type: "bar",
      width: "full",
      category: "performance",
      eventTypes: ["tool_call"],
      getData: async (c, s) => {
        const hours = readScopeHours(s);
        const d = c.base.dialecte;
        const rows = await periodRows(
          c,
          "tool_error_rate",
          hours,
          `
                    SELECT ${jsonGet("tags_json", "tool", d)}   AS tool,
                           ${jsonGet("tags_json", "status", d)} AS st,
                           COUNT(*) AS n
                    FROM metric_events
                    WHERE event_type='tool_call' AND created_at > ?
                    GROUP BY tool, st
                    ORDER BY tool, st
                `,
        );
        const comptes = new Map<string, { error: number; total: number }>();
        for (const [tool, st, n] of rows) {
          const nom = storedLabel(tool, "unknown");
          const nombre = storedCount(n, "tool call count");
          let seau = comptes.get(nom);
          if (seau === undefined) comptes.set(nom, (seau = { error: 0, total: 0 }));
          if (storedLabel(st, "ok") === "error") seau.error += nombre;
          seau.total += nombre;
        }
        const triables: [string, number, number][] = [];
        for (const [outil, b] of comptes) {
          if (b.total < 5) continue;
          triables.push([outil, (b.error / b.total) * 100.0, b.total]);
        }
        triables.sort((a, b) => b[1] - a[1] || b[2] - a[2]);
        const top = triables.slice(0, 10);
        const taux = top.map(([, r]) => Number(fixedText(r, 1)));
        return {
          labels: top.map(([t]) => t),
          datasets: [
            {
              label: t("server:metrics.series.error_rate_over", { period: scopeLabelOutils(hours) }),
              data: taux,
              backgroundColor: taux.map(couleurTaux),
            },
          ],
          tooltips: top.map(([t, r, n]) => ({ tool: t, rate: Number(fixedText(r, 1)), calls: n })),
          scope_hours: hours,
          scopes_available: [...SCOPE_HOURS_CHOICES],
        };
      },
    }),
    fournisseur({
      id: "tool_call_volume",
      title: "server:metrics.title.tool_call_volume",
      type: "bar",
      width: "full",
      category: "performance",
      getData: async (c, s) => {
        const hours = readScopeHours(s);
        const rows = await periodRows(
          c,
          "tool_call_volume",
          hours,
          `
                    SELECT tool_name, COUNT(*) AS n
                    FROM tool_call_metrics
                    WHERE ts > ?
                    GROUP BY tool_name
                    ORDER BY n DESC
                    LIMIT 10
                `,
        );
        return {
          labels: rows.map((r) => r[0]),
          datasets: [
            {
              label: t("server:metrics.series.calls_over", { period: scopeLabelOutils(hours) }),
              data: rows.map((r) => storedCount(r[1], "tool call count")),
              backgroundColor: "#3B82F6",
            },
          ],
          scope_hours: hours,
          scopes_available: [...SCOPE_HOURS_CHOICES],
        };
      },
    }),
    fournisseur({
      id: "tool_call_latency",
      title: "server:metrics.title.tool_call_latency",
      type: "bar",
      width: "full",
      category: "performance",
      getData: async (c, s) => {
        const hours = readScopeHours(s);
        const rows = await periodRows(
          c,
          "tool_call_latency",
          hours,
          `
                    SELECT tool_name,
                           AVG(duration_ms) AS avg_ms,
                           COUNT(*)         AS n
                    FROM tool_call_metrics
                    WHERE ts > ? AND status='success'
                    GROUP BY tool_name
                    HAVING COUNT(*) >= 3
                    ORDER BY avg_ms DESC
                    LIMIT 10
                `,
        );
        const moyennes = rows.map((r) => Number(fixedText(storedAmount(r[1], "tool latency"), 1)));
        return {
          labels: rows.map((r) => r[0]),
          datasets: [
            {
              label: t("server:metrics.series.duration_over", { period: scopeLabelOutils(hours) }),
              data: moyennes,
              backgroundColor: moyennes.map(couleurDuree),
            },
          ],
          tooltips: rows.map((r) => ({
            tool: r[0],
            avg_ms: Number(fixedText(storedAmount(r[1], "tool latency"), 1)),
            calls: storedCount(r[2], "tool call count"),
          })),
          scope_hours: hours,
          scopes_available: [...SCOPE_HOURS_CHOICES],
        };
      },
    }),
    tile({
      id: "kpi_tool_failures",
      title: "server:metrics.title.kpi_tool_failures",
      icon: "ph-warning-octagon",
      color: "rose",
      category: "performance",
      read: async (c, _hours, asked) => {
        const hours = readScopeHours(asked);
        const [r] = await periodRows(
          c,
          "kpi_tool_failures",
          hours,
          "SELECT COUNT(*) FROM tool_call_metrics WHERE ts > ? AND status != 'success'",
        );
        const n = storedCount(r?.[0], "tool failure count");
        return {
          value: n,
          unit: t("server:metrics.unit.failures_over", { period: scopeLabelOutils(hours) }),
          state: n ? "warn" : null,
          scope_hours: hours,
          scopes_available: [...SCOPE_HOURS_CHOICES],
        };
      },
    }),
  ];
}
