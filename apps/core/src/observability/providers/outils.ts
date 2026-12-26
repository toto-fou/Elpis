// SPDX-License-Identifier: MIT
/** apps/core/src/observability/providers/outils.ts — widgets des appels d'outils : taux d'erreur, volume, latence, échecs (shared_infra/observability/metrics/_v17_providers.py). */
import { fixedText } from "@elpis/common";
import { jsonGet } from "@elpis/db";

import { journal } from "../../journal";
import { t } from "../../language";
import { storedAmount, storedCount, storedLabel } from "../figures-schema";
import { fournisseur, maintenant, tightScopeLabel } from "./base";
import type { Fournisseur } from "./base";

const log = journal("metrics");

const AVAILABLE_SCOPES_HOURS = [24, 168, 720] as const;

/** The period of the figures: the first known one that holds `hours`. */
function scopeLabelOutils(hours: number): string {
  return tightScopeLabel(AVAILABLE_SCOPES_HOURS.find((h) => hours <= h) ?? hours);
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

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Widgets de _v17_providers.py, dans l'ordre de `register_all`. */
export function fournisseursOutils(): Fournisseur[] {
  return [
    fournisseur({
      id: "tool_error_rate",
      title: "server:metrics.title.tool_error_rate",
      type: "bar",
      width: "full",
      icon: "ph-wrench",
      color: "rose",
      category: "performance",
      eventTypes: ["tool_call"],
      getData: async (c, s) => {
        const hours = readScopeHours(s);
        const comptes = new Map<string, { ok: number; error: number; total: number }>();
        try {
          const d = c.base.dialecte;
          const rows = await c.base.valeurs(
            `
                    SELECT ${jsonGet("tags_json", "tool", d)}   AS tool,
                           ${jsonGet("tags_json", "status", d)} AS st,
                           COUNT(*) AS n
                    FROM metric_events
                    WHERE event_type='tool_call' AND created_at > ?
                    GROUP BY tool, st
                    ORDER BY tool, st
                `,
            [maintenant() - hours * 3600],
          );
          for (const [tool, st, n] of rows) {
            const nom = storedLabel(tool, "unknown");
            const nombre = storedCount(n, "tool call count");
            let seau = comptes.get(nom);
            if (seau === undefined) comptes.set(nom, (seau = { ok: 0, error: 0, total: 0 }));
            if (storedLabel(st, "ok") === "error") seau.error += nombre;
            else seau.ok += nombre;
            seau.total += nombre;
          }
        } catch (e) {
          log.warn(`[v17/tool_error_rate] query failed: ${message(e)}`);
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
          scopes_available: [...AVAILABLE_SCOPES_HOURS],
        };
      },
    }),
    fournisseur({
      id: "tool_call_volume",
      title: "server:metrics.title.tool_call_volume",
      type: "bar",
      width: "full",
      icon: "ph-stack",
      color: "blue",
      category: "performance",
      getData: async (c, s) => {
        const hours = readScopeHours(s);
        let rows: unknown[][] = [];
        try {
          rows = await c.base.valeurs(
            `
                    SELECT tool_name, COUNT(*) AS n
                    FROM tool_call_metrics
                    WHERE ts > ?
                    GROUP BY tool_name
                    ORDER BY n DESC
                    LIMIT 10
                `,
            [maintenant() - hours * 3600],
          );
        } catch (e) {
          log.warn(`[v17/tool_call_volume] query failed: ${message(e)}`);
        }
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
          scopes_available: [...AVAILABLE_SCOPES_HOURS],
        };
      },
    }),
    fournisseur({
      id: "tool_call_latency",
      title: "server:metrics.title.tool_call_latency",
      type: "bar",
      width: "full",
      icon: "ph-gauge",
      color: "amber",
      category: "performance",
      getData: async (c, s) => {
        const hours = readScopeHours(s);
        let rows: unknown[][] = [];
        try {
          rows = await c.base.valeurs(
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
            [maintenant() - hours * 3600],
          );
        } catch (e) {
          log.warn(`[v17/tool_call_latency] query failed: ${message(e)}`);
        }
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
          scopes_available: [...AVAILABLE_SCOPES_HOURS],
        };
      },
    }),
    fournisseur({
      id: "kpi_tool_failures",
      title: "server:metrics.title.kpi_tool_failures",
      type: "value",
      width: "1/4",
      icon: "ph-warning-octagon",
      color: "rose",
      category: "performance",
      getData: async (c, s) => {
        const hours = readScopeHours(s);
        let n = 0;
        try {
          const [r] = await c.base.valeurs(
            "SELECT COUNT(*) FROM tool_call_metrics WHERE ts > ? AND status != 'success'",
            [maintenant() - hours * 3600],
          );
          n = storedCount(r?.[0], "tool failure count");
        } catch (e) {
          log.warn(`[v17/kpi_tool_failures] query failed: ${message(e)}`);
        }
        return {
          value: n,
          unit: t("server:metrics.unit.failures_over", { period: scopeLabelOutils(hours) }),
          color: "rose",
          icon: "ph-warning-octagon",
          state: n ? "warn" : null,
          scope_hours: hours,
          scopes_available: [...AVAILABLE_SCOPES_HOURS],
        };
      },
    }),
  ];
}
