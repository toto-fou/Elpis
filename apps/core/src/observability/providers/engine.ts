// SPDX-License-Identifier: MIT
/** apps/core/src/observability/providers/engine.ts — legacy dashboard widgets: activity, volume, performance, system and charts (shared_infra/observability/metrics/engine.py). */
import { dirname } from "node:path";

import { bestEffort, estDict, fixedText, warnThrottled } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { config } from "@elpis/config";
import { jsonGet, localStrftime, round as roundSql } from "@elpis/db";
import type { Executeur } from "@elpis/db";
import { formatsFor } from "@elpis/i18n";

import { sharedLogPath } from "../../events/shared-log";
import { currentLanguage, decimals, t } from "../../language";
import { gaugeUnionParams, gaugeUnionSql } from "../echantillonneur";
import { storedAmount, storedCount, storedFigure, storedLabel } from "../figures-schema";
import {
  avgMetric,
  bucketLabel,
  countMetric,
  distinctUsers,
  fillState,
  fournisseur,
  maintenant,
  nomCourt,
  percent,
  percentileMetric,
  percentilesMetric,
  scopeHours,
  scopeLabel,
} from "./base";
import type { Fournisseur } from "./base";

const GB = 1024 ** 3;
const MB = 1024 ** 2;

/** A SQL REAL value, `null` when it is absent or unreadable. */
function floatOrNull(v: unknown): number | null {
  return storedFigure(v, "chart value") ?? null;
}

async function countRows(x: Executeur, sql: string): Promise<number> {
  const [r] = await x.valeurs(sql);
  return storedCount(r?.[0], "count");
}

/** Readable size: GB with two decimals, MB or KB rounded to the unit. */
function sizeValue(n: number, color: string, icon: string): Dict {
  if (n >= GB) return { value: decimals(n / GB, 2), unit: t("server:metrics.unit.gb"), color, icon };
  if (n >= MB) return { value: fixedText(n / MB, 0), unit: t("server:metrics.unit.mb"), color, icon };
  return { value: fixedText(n / 1024, 0), unit: t("server:metrics.unit.kb"), color, icon };
}

function lineSeries(
  label: string,
  data: unknown[],
  hex: string,
  rgba: string,
  pointRadius: number,
  fill: boolean = true,
): Dict {
  return {
    label,
    data,
    borderColor: hex,
    backgroundColor: rgba,
    tension: 0.4,
    fill,
    borderWidth: 2,
    pointRadius,
  };
}

/** `_proc_trend_chart`: MAX per hour (the worst process), old and new samples merged, chronological order. */
async function procTrendChart(
  x: Executeur,
  series: readonly (readonly [string, string, string, boolean])[],
  days = 7,
): Promise<Dict> {
  const bucket = localStrftime("%Y-%m-%d %H", "created_at", x.dialecte);
  const datasets: Dict[] = [];
  let labels: unknown[] = [];
  const since = maintenant() - days * 86400;
  for (const [metric, label, color, fill] of series) {
    const rows = await x.valeurs(
      `SELECT h, ${roundSql("MAX(v)", 1, x.dialecte)} AS v FROM (${gaugeUnionSql(bucket, x.dialecte)}) AS g
                    WHERE v IS NOT NULL GROUP BY h ORDER BY MIN(ts) ASC`,
      gaugeUnionParams(metric, since),
    );
    if (rows.length > labels.length)
      labels = rows.map((r) => {
        const [day = "", hour = ""] = storedLabel(r[0], "").split(" ");
        return `${bucketLabel(day)} ${t("server:metrics.hour", { hour })}`;
      });
    datasets.push({
      label,
      data: rows.map((r) => storedAmount(r[1], "chart value")),
      borderColor: `rgb(${color})`,
      backgroundColor: `rgba(${color},0.1)`,
      tension: 0.4,
      fill,
      borderWidth: 2,
      pointRadius: 0,
    });
  }
  return { labels, datasets };
}

/** `_daily_chart`: count per day in chronological order, as bars or a line. */
async function dailyChart(
  x: Executeur,
  eventType: string,
  label: string,
  color: string,
  days = 7,
  chartType: "bar" | "line" = "bar",
): Promise<Dict> {
  const rows = await x.valeurs(
    `SELECT ${localStrftime("%Y-%m-%d", "created_at", x.dialecte)} as d, COUNT(*) as c
            FROM metric_events WHERE event_type=? AND created_at>? GROUP BY d ORDER BY MIN(created_at) ASC`,
    [eventType, maintenant() - days * 86400],
  );
  const ds: Dict = { label, data: rows.map((r) => storedCount(r[1], "chart count")) };
  if (chartType === "bar") Object.assign(ds, { backgroundColor: `rgba(${color},0.7)`, borderRadius: 4 });
  else
    Object.assign(ds, {
      borderColor: `rgb(${color})`,
      backgroundColor: `rgba(${color},0.1)`,
      tension: 0.4,
      fill: true,
      borderWidth: 2,
      pointRadius: 4,
    });
  return { labels: rows.map((r) => bucketLabel(storedLabel(r[0], ""))), datasets: [ds] };
}

/** Hourly average (folded over 24 h) of an event type, rounded to `digits`. */
async function hourlyAverage(
  x: Executeur,
  eventType: string,
  digits: number,
  positiveOnly: boolean,
): Promise<unknown[][]> {
  return x.valeurs(
    `SELECT ${localStrftime("%H:00", "created_at", x.dialecte)} as h, ${roundSql("AVG(value)", digits, x.dialecte)} as v
                FROM metric_events WHERE event_type='${eventType}' AND created_at>?${positiveOnly ? " AND value>0" : ""} GROUP BY h ORDER BY h ASC`,
    [maintenant() - 86400],
  );
}

const EXTENSION_COLORS = [
  "#3b82f6",
  "#10b981",
  "#f59e0b",
  "#ef4444",
  "#8b5cf6",
  "#06b6d4",
  "#f97316",
  "#84cc16",
];
const USER_COLORS = [
  "#10b981",
  "#3b82f6",
  "#f59e0b",
  "#ef4444",
  "#8b5cf6",
  "#06b6d4",
  "#f97316",
  "#84cc16",
  "#ec4899",
  "#6366f1",
];

/** Widgets of engine.py, in the registration order of the registry. */
export function engineProviders(): Fournisseur[] {
  const widgetValue = (
    value: unknown,
    unit: string,
    color: string,
    icon: string,
    others: Dict = {},
  ): Dict => ({
    value,
    unit,
    color,
    icon,
    ...others,
  });
  return [
    fournisseur({
      id: "kpi_users",
      title: "server:metrics.title.kpi_users",
      type: "value",
      width: "1/4",
      icon: "ph-users",
      color: "blue",
      category: "activity",
      getData: async (c) =>
        widgetValue(
          await countRows(c.base, "SELECT COUNT(*) FROM users"),
          t("server:metrics.unit.accounts"),
          "blue",
          "ph-users",
        ),
    }),
    fournisseur({
      id: "kpi_dau",
      title: "server:metrics.title.kpi_dau",
      type: "value",
      width: "1/4",
      icon: "ph-user-circle",
      color: "emerald",
      category: "activity",
      eventTypes: ["message_sent"],
      getData: async (c, s) => {
        const h = scopeHours(s);
        return widgetValue(
          await distinctUsers(c.base, h),
          t("server:metrics.unit.active_over", { period: scopeLabel(h) }),
          "emerald",
          "ph-user-circle",
        );
      },
    }),
    fournisseur({
      id: "kpi_wau",
      title: "server:metrics.title.kpi_wau",
      type: "value",
      width: "1/4",
      icon: "ph-users-three",
      color: "emerald",
      category: "activity",
      eventTypes: ["message_sent"],
      getData: async (c) =>
        widgetValue(
          await distinctUsers(c.base, 24 * 7),
          t("server:metrics.unit.users_7d"),
          "emerald",
          "ph-users-three",
        ),
    }),
    fournisseur({
      id: "kpi_mau",
      title: "server:metrics.title.kpi_mau",
      type: "value",
      width: "1/4",
      icon: "ph-users-four",
      color: "emerald",
      category: "activity",
      eventTypes: ["message_sent"],
      getData: async (c) =>
        widgetValue(
          await distinctUsers(c.base, 24 * 30),
          t("server:metrics.unit.users_30d"),
          "emerald",
          "ph-users-four",
        ),
    }),
    fournisseur({
      id: "kpi_chats",
      title: "server:metrics.title.kpi_chats",
      type: "value",
      width: "1/4",
      icon: "ph-chat-dots",
      color: "purple",
      category: "activity",
      getData: async (c) =>
        widgetValue(
          await countRows(c.base, "SELECT COUNT(*) FROM chats WHERE archived=0"),
          t("server:metrics.unit.active_chats"),
          "purple",
          "ph-chat-dots",
        ),
    }),
    fournisseur({
      id: "kpi_new_chats",
      title: "server:metrics.title.kpi_new_chats",
      type: "value",
      width: "1/4",
      icon: "ph-plus-circle",
      color: "violet",
      category: "activity",
      eventTypes: ["new_chat"],
      getData: async (c) =>
        widgetValue(
          await countMetric(c.base, "new_chat"),
          t("server:metrics.unit.chats_24h"),
          "violet",
          "ph-plus-circle",
        ),
    }),
    fournisseur({
      id: "kpi_logins",
      title: "server:metrics.title.kpi_logins",
      type: "value",
      width: "1/4",
      icon: "ph-sign-in",
      color: "blue",
      category: "activity",
      eventTypes: ["user_login"],
      getData: async (c) =>
        widgetValue(
          await countMetric(c.base, "user_login"),
          t("server:metrics.unit.logins_24h"),
          "blue",
          "ph-sign-in",
        ),
    }),
    fournisseur({
      id: "kpi_groups",
      title: "server:metrics.title.kpi_groups",
      type: "value",
      width: "1/4",
      icon: "ph-users-three",
      color: "teal",
      category: "activity",
      getData: async (c) => {
        let n: number;
        try {
          n = await countRows(c.base, 'SELECT COUNT(*) FROM "groups"');
        } catch {
          n = 0;
        }
        return widgetValue(n, t("server:metrics.unit.groups"), "teal", "ph-users-three");
      },
    }),
    fournisseur({
      id: "kpi_archived",
      title: "server:metrics.title.kpi_archived",
      type: "value",
      width: "1/4",
      icon: "ph-archive",
      color: "slate",
      category: "activity",
      getData: async (c) =>
        widgetValue(
          await countRows(c.base, "SELECT COUNT(*) FROM chats WHERE archived=1"),
          t("server:metrics.unit.archived"),
          "slate",
          "ph-archive",
        ),
    }),
    fournisseur({
      id: "kpi_messages",
      title: "server:metrics.title.kpi_messages",
      type: "value",
      width: "1/4",
      icon: "ph-chat-text",
      color: "sky",
      category: "volume",
      eventTypes: ["message_sent"],
      getData: async (c, s) => {
        const h = scopeHours(s);
        return widgetValue(
          await countMetric(c.base, "message_sent", h),
          t("server:metrics.unit.messages_over", { period: scopeLabel(h) }),
          "sky",
          "ph-chat-text",
        );
      },
    }),
    fournisseur({
      id: "kpi_avg_msgs_per_chat",
      title: "server:metrics.title.kpi_avg_msgs_per_chat",
      type: "value",
      width: "1/4",
      icon: "ph-conversation",
      color: "sky",
      category: "volume",
      eventTypes: ["message_sent", "new_chat"],
      getData: async (c) => {
        let average: unknown;
        try {
          const column = c.base.dialecte === "postgres" ? "messages_json::json" : "messages_json";
          const [r] = await c.base.valeurs(`SELECT AVG(json_array_length(${column})) FROM chats`);
          const v = r?.[0];
          average = typeof v === "number" && v ? Number(fixedText(v, 1)) : 0;
        } catch {
          average = 0;
        }
        return widgetValue(average, t("server:metrics.unit.messages_per_chat"), "sky", "ph-conversation");
      },
    }),
    fournisseur({
      id: "kpi_sandbox_writes",
      title: "server:metrics.title.kpi_sandbox_writes",
      type: "value",
      width: "1/4",
      icon: "ph-file-code",
      color: "emerald",
      category: "volume",
      eventTypes: ["sandbox_write"],
      getData: async (c) =>
        widgetValue(
          await countMetric(c.base, "sandbox_write"),
          t("server:metrics.unit.files_24h"),
          "emerald",
          "ph-file-code",
        ),
    }),
    fournisseur({
      id: "kpi_tool_calls",
      title: "server:metrics.title.kpi_tool_calls",
      type: "value",
      width: "1/4",
      icon: "ph-wrench",
      color: "amber",
      category: "volume",
      eventTypes: ["tool_call"],
      getData: async (c) =>
        widgetValue(
          await countMetric(c.base, "tool_call"),
          t("server:metrics.unit.calls_24h"),
          "amber",
          "ph-wrench",
        ),
    }),
    fournisseur({
      id: "kpi_model_loads",
      title: "server:metrics.title.kpi_model_loads",
      type: "value",
      width: "1/4",
      icon: "ph-upload",
      color: "blue",
      category: "volume",
      eventTypes: ["model_load"],
      getData: async (c) =>
        widgetValue(
          await countMetric(c.base, "model_load"),
          t("server:metrics.unit.loads_24h"),
          "blue",
          "ph-upload",
        ),
    }),
    fournisseur({
      id: "kpi_total_messages",
      title: "server:metrics.title.kpi_total_messages",
      type: "value",
      width: "1/4",
      icon: "ph-chats",
      color: "emerald",
      category: "volume",
      eventTypes: ["message_sent"],
      getData: async (c) => {
        const n = await countRows(
          c.base,
          "SELECT COUNT(*) FROM metric_events WHERE event_type='message_sent'",
        );
        return widgetValue(
          n >= 1000 ? `${decimals(n / 1000)}k` : String(n),
          t("server:metrics.unit.messages"),
          "emerald",
          "ph-chats",
        );
      },
    }),
    fournisseur({
      id: "kpi_avg_tps",
      title: "server:metrics.title.kpi_avg_tps",
      type: "value",
      width: "1/4",
      icon: "ph-speedometer",
      color: "orange",
      category: "performance",
      eventTypes: ["write_tps"],
      getData: async (c, s) => {
        const h = scopeHours(s);
        return widgetValue(
          await avgMetric(c.base, "write_tps", h),
          t("server:metrics.unit.tokens_per_second"),
          "orange",
          "ph-speedometer",
          {
            detail: t("server:metrics.detail.average_over", { period: scopeLabel(h) }),
          },
        );
      },
    }),
    fournisseur({
      id: "kpi_latency",
      title: "server:metrics.title.kpi_latency",
      type: "value",
      width: "1/4",
      icon: "ph-timer",
      color: "rose",
      category: "performance",
      eventTypes: ["llm_latency"],
      getData: async (c) =>
        widgetValue(
          await avgMetric(c.base, "llm_latency"),
          t("server:metrics.unit.seconds_per_answer"),
          "rose",
          "ph-timer",
        ),
    }),
    fournisseur({
      id: "kpi_latency_p95",
      title: "server:metrics.title.kpi_latency_p95",
      type: "value",
      width: "1/4",
      icon: "ph-arrow-up-right",
      color: "rose",
      category: "performance",
      eventTypes: ["llm_latency"],
      getData: async (c, s) => {
        const h = scopeHours(s);
        return widgetValue(
          await percentileMetric(c.base, "llm_latency", h, 95),
          t("server:metrics.unit.seconds_p95"),
          "rose",
          "ph-arrow-up-right",
          {
            detail: t("server:metrics.detail.over", { period: scopeLabel(h) }),
          },
        );
      },
    }),
    fournisseur({
      id: "kpi_latency_p99",
      title: "server:metrics.title.kpi_latency_p99",
      type: "value",
      width: "1/4",
      icon: "ph-warning",
      color: "red",
      category: "performance",
      eventTypes: ["llm_latency"],
      getData: async (c) =>
        widgetValue(
          await percentileMetric(c.base, "llm_latency", 24, 99),
          t("server:metrics.unit.seconds_p99"),
          "red",
          "ph-warning",
        ),
    }),
    fournisseur({
      id: "kpi_kv_prefix_reuse",
      title: "server:metrics.title.kpi_kv_prefix_reuse",
      type: "value",
      width: "1/4",
      icon: "ph-recycle",
      color: "emerald",
      category: "performance",
      purgeSpec: null,
      getData: async (c, s) => {
        const h = scopeHours(s);
        const [row] = await c.base.valeurs(
          "SELECT COALESCE(SUM(cache_reported_calls), 0), COALESCE(SUM(cache_hit_calls), 0) FROM usage_events WHERE ts > ?",
          [maintenant() - h * 3600],
        );
        const [requests, hits] = [
          storedCount(row?.[0], "cache requests"),
          storedCount(row?.[1], "cache hits"),
        ];
        if (!requests)
          return widgetValue("—", t("server:metrics.unit.no_request"), "slate", "ph-recycle", {
            detail: t("server:metrics.detail.over", { period: scopeLabel(h) }),
          });
        return widgetValue(
          percent(Number(fixedText((100.0 * hits) / requests, 1))),
          t("server:metrics.unit.of_requests"),
          "emerald",
          "ph-recycle",
          { detail: t("server:metrics.detail.requests_measured", { hits, requests, period: scopeLabel(h) }) },
        );
      },
    }),
    fournisseur({
      id: "kpi_top_model",
      title: "server:metrics.title.kpi_top_model",
      type: "value",
      width: "1/4",
      icon: "ph-robot",
      color: "indigo",
      category: "performance",
      getData: async (c, s) => {
        const hours = s ? Math.trunc(s) : 24;
        const [row] = await c.base.valeurs(
          `SELECT model, COUNT(*) AS c FROM usage_events
                   WHERE ts > ? AND model <> ''
                   GROUP BY model ORDER BY c DESC, model LIMIT 1`,
          [maintenant() - hours * 3600],
        );
        const raw = storedLabel(row?.[0], "");
        const name = raw ? (raw.split("/").pop() ?? "") : "—";
        return widgetValue(nomCourt(name), t("server:metrics.unit.top_model"), "indigo", "ph-robot");
      },
    }),
    fournisseur({
      id: "kpi_llm_status",
      ttlMs: 5_000,
      sansPeriode: true,
      title: "server:metrics.title.kpi_llm_status",
      type: "value",
      width: "1/4",
      icon: "ph-hard-drives",
      color: "blue",
      category: "performance",
      getData: async (c) => {
        try {
          const h = await c.santeLlm();
          if (h["server_reachable"] !== true)
            return {
              value: t("server:metrics.value.offline"),
              unit: t("server:metrics.unit.server"),
              color: "red",
              icon: "ph-hard-drives",
              state: "danger",
            };
          const models = Object.hasOwn(h, "models_loaded") ? h["models_loaded"] : [];
          let name = "—";
          if (Array.isArray(models) && models.length > 0) {
            const first = (models as unknown[])[0];
            const id = estDict(first) && Object.hasOwn(first, "id") ? first["id"] : undefined;
            if (typeof id !== "string") throw new Error("models_loaded is unreadable");
            name = id.split("/").pop() ?? "";
          }
          return {
            value: nomCourt(name),
            unit: Object.hasOwn(h, "status") ? h["status"] : "ok",
            color: "emerald",
            icon: "ph-hard-drives",
          };
        } catch (e) {
          warnThrottled("[observability] llm server widget", e);
          return {
            value: t("server:metrics.status.error"),
            unit: t("server:metrics.unit.server"),
            color: "red",
            icon: "ph-hard-drives",
            state: "danger",
          };
        }
      },
    }),
    fournisseur({
      id: "kpi_disk",
      ttlMs: 5_000,
      sansPeriode: true,
      title: "server:metrics.title.kpi_disk",
      type: "value",
      width: "1/4",
      icon: "ph-hard-drive",
      color: "amber",
      category: "system",
      getData: async (c) => {
        const d = c.systeme.diskUsage("/");
        return {
          value: decimals(d.used / GB),
          unit: t("server:metrics.unit.of_gb", { total: decimals(d.total / GB) }),
          color: d.percent < 80 ? "amber" : "red",
          icon: "ph-hard-drive",
          state: fillState(d.percent),
        };
      },
    }),
    fournisseur({
      id: "kpi_ram",
      ttlMs: 5_000,
      sansPeriode: true,
      title: "server:metrics.title.kpi_ram",
      type: "value",
      width: "1/4",
      icon: "ph-memory",
      color: "purple",
      category: "system",
      getData: async (c) => {
        const m = c.systeme.virtualMemory();
        return {
          value: decimals(m.used / GB),
          unit: t("server:metrics.unit.of_gb", { total: decimals(m.total / GB) }),
          color: m.percent < 80 ? "purple" : "red",
          icon: "ph-memory",
          state: fillState(m.percent),
        };
      },
    }),
    fournisseur({
      id: "kpi_db_size",
      ttlMs: 5_000,
      sansPeriode: true,
      title: "server:metrics.title.kpi_db_size",
      type: "value",
      width: "1/4",
      icon: "ph-database",
      color: "cyan",
      category: "system",
      getData: async (c) => sizeValue(c.systeme.tailleBase(), "cyan", "ph-database"),
    }),
    fournisseur({
      id: "kpi_sandbox_storage",
      ttlMs: 5_000,
      sansPeriode: true,
      title: "server:metrics.title.kpi_sandbox_storage",
      type: "value",
      width: "1/4",
      icon: "ph-folder",
      color: "orange",
      category: "system",
      getData: async (c) => {
        let n: number;
        try {
          n = await c.systeme.tailleDossier(config.SANDBOX_DIR);
        } catch {
          n = 0;
        }
        return sizeValue(n, "orange", "ph-folder");
      },
    }),
    fournisseur({
      id: "kpi_uptime",
      ttlMs: 5_000,
      sansPeriode: true,
      title: "server:metrics.title.kpi_uptime",
      type: "value",
      width: "1/4",
      icon: "ph-clock-clockwise",
      color: "teal",
      category: "system",
      getData: async (c) => {
        try {
          const secs = Math.trunc(maintenant() - c.systeme.createTime());
          const d = Math.floor(secs / 86400);
          const h = Math.floor((secs - d * 86400) / 3600);
          const m = Math.floor((secs - d * 86400 - h * 3600) / 60);
          const label =
            d > 0
              ? t("server:metrics.value.uptime_days", { days: d, hours: h })
              : h > 0
                ? `${h}h ${m}m`
                : `${m}m`;
          return {
            value: label,
            unit: t("server:metrics.unit.since_startup"),
            color: "teal",
            icon: "ph-clock-clockwise",
          };
        } catch (e) {
          warnThrottled("[observability] uptime widget", e);
          return {
            value: "—",
            unit: t("server:metrics.unit.since_startup"),
            color: "slate",
            icon: "ph-clock-clockwise",
          };
        }
      },
    }),
    fournisseur({
      id: "system_load",
      title: "server:metrics.title.system_load",
      type: "line",
      width: "full",
      ttlMs: 1000,
      getData: async (c) => {
        const h = [...c.historique()];
        let logical: number;
        let physical: number;
        let ramGb: unknown;
        let ghz: unknown;
        try {
          logical = c.systeme.cpuCountLogical() || 1;
          physical = c.systeme.cpuCountCores() || logical;
          ramGb = Number(fixedText(c.systeme.virtualMemory().total / GB, 1));
          const f = c.systeme.cpuFreq();
          ghz = f && f.current ? Number(fixedText(f.current / 1000, 2)) : null;
        } catch {
          logical = physical = 0;
          ramGb = 0;
          ghz = null;
        }
        const freq =
          ghz !== null && Number(ghz) ? ` @ ${formatsFor(currentLanguage()).number(Number(ghz))} GHz` : "";
        return {
          title: t("server:metrics.system_load_title", {
            cores: physical,
            threads: logical,
            frequency: freq,
            ram: Number(ramGb),
          }),
          host: { cores_logical: logical, cores_physical: physical, ram_total_gb: ramGb, cpu_ghz: ghz },
          labels: h.map((p) => p.time),
          datasets: [
            {
              label: t("server:metrics.series.cpu"),
              data: h.map((p) => p.cpu),
              borderColor: "#3b82f6",
              backgroundColor: "rgba(59,130,246,0.08)",
              borderWidth: 2,
              tension: 0.4,
              fill: true,
              pointRadius: 0,
            },
            {
              label: t("server:metrics.series.ram"),
              data: h.map((p) => p.ram),
              borderColor: "#8b5cf6",
              backgroundColor: "rgba(139,92,246,0.08)",
              borderWidth: 2,
              tension: 0.4,
              fill: true,
              pointRadius: 0,
            },
          ],
        };
      },
    }),
    fournisseur({
      id: "disk_io",
      title: "server:metrics.title.disk_io",
      type: "line",
      width: "full",
      ttlMs: 1000,
      getData: async (c) => {
        const h = [...c.historique()];
        return {
          labels: h.map((p) => p.time),
          datasets: [
            {
              label: t("server:metrics.series.disk_read"),
              data: h.map((p) => p.disk_read),
              borderColor: "#10b981",
              backgroundColor: "rgba(16,185,129,0.08)",
              borderWidth: 2,
              tension: 0.4,
              fill: true,
              pointRadius: 0,
            },
            {
              label: t("server:metrics.series.disk_write"),
              data: h.map((p) => p.disk_write),
              borderColor: "#ef4444",
              backgroundColor: "rgba(239,68,68,0.08)",
              borderWidth: 2,
              tension: 0.4,
              fill: true,
              pointRadius: 0,
            },
          ],
        };
      },
    }),
    fournisseur({
      id: "proc_live",
      title: "server:metrics.title.proc_live",
      type: "line",
      width: "full",
      category: "system",
      ttlMs: 1000,
      getData: async (c) => {
        const h = [...c.historique()];
        return {
          labels: h.map((p) => p.time),
          datasets: [
            {
              label: t("server:metrics.series.rss"),
              data: h.map((p) => p.rss_mb),
              borderColor: "#8b5cf6",
              backgroundColor: "rgba(139,92,246,0.08)",
              borderWidth: 2,
              tension: 0.4,
              fill: true,
              pointRadius: 0,
            },
            {
              label: t("server:metrics.series.open_fds"),
              data: h.map((p) => p.num_fds),
              borderColor: "#f59e0b",
              backgroundColor: "rgba(245,158,11,0.08)",
              borderWidth: 2,
              tension: 0.4,
              fill: false,
              pointRadius: 0,
            },
            {
              label: t("server:metrics.series.threads"),
              data: h.map((p) => p.num_threads),
              borderColor: "#10b981",
              backgroundColor: "rgba(16,185,129,0.08)",
              borderWidth: 2,
              tension: 0.4,
              fill: false,
              pointRadius: 0,
            },
          ],
        };
      },
    }),
    fournisseur({
      id: "proc_resources",
      title: "server:metrics.title.proc_resources",
      type: "line",
      width: "full",
      category: "system",
      getData: (c) =>
        procTrendChart(c.base, [
          ["proc_rss_mb", t("server:metrics.series.rss"), "139,92,246", true],
          ["proc_num_fds", t("server:metrics.series.open_fds"), "245,158,11", false],
          ["proc_num_threads", t("server:metrics.series.threads"), "16,185,129", false],
        ]),
    }),
    fournisseur({
      id: "proc_app_counters",
      title: "server:metrics.title.proc_app_counters",
      type: "line",
      width: "full",
      category: "system",
      getData: (c) =>
        procTrendChart(c.base, [
          ["proc_active_chat_tasks", t("server:metrics.series.chat_tasks"), "59,130,246", false],
          ["proc_pty_terminals", t("server:metrics.series.pty"), "239,68,68", false],
          ["proc_sse_clients", t("server:metrics.series.sse_clients"), "16,185,129", false],
          ["proc_bg_tasks", t("server:metrics.series.bg_tasks"), "245,158,11", false],
          ["proc_routine_tasks", t("server:metrics.series.routines"), "168,85,247", false],
          ["proc_sqlite_wal_mb", t("server:metrics.series.wal"), "6,182,212", true],
        ]),
    }),
    fournisseur({
      id: "write_tps_history",
      title: "server:metrics.title.write_tps_history",
      type: "line",
      width: "1/2",
      eventTypes: ["write_tps"],
      getData: async (c) => {
        const rows = await hourlyAverage(c.base, "write_tps", 1, true);
        return {
          labels: rows.map((r) => r[0]),
          datasets: [
            lineSeries(
              t("server:metrics.series.average_speed"),
              rows.map((r) => floatOrNull(r[1])),
              "#f97316",
              "rgba(249,115,22,0.1)",
              3,
            ),
          ],
        };
      },
    }),
    fournisseur({
      id: "llm_latency_history",
      title: "server:metrics.title.llm_latency_history",
      type: "line",
      width: "1/2",
      eventTypes: ["llm_latency"],
      getData: async (c) => {
        const rows = await hourlyAverage(c.base, "llm_latency", 2, true);
        return {
          labels: rows.map((r) => r[0]),
          datasets: [
            lineSeries(
              t("server:metrics.series.latency"),
              rows.map((r) => floatOrNull(r[1])),
              "#ec4899",
              "rgba(236,72,153,0.1)",
              3,
            ),
          ],
        };
      },
    }),
    fournisseur({
      id: "latency_percentiles",
      title: "server:metrics.title.latency_percentiles",
      type: "bar",
      width: "1/2",
      eventTypes: ["llm_latency"],
      getData: async (c, s) => {
        const h = scopeHours(s);
        const ps = [50, 75, 95, 99];
        const vals = await percentilesMetric(c.base, "llm_latency", h, ps);
        return {
          labels: ps.map((p) => `P${p}`),
          datasets: [
            {
              label: t("server:metrics.series.seconds"),
              data: vals,
              backgroundColor: ["#10b981", "#3b82f6", "#f59e0b", "#ef4444"],
              borderRadius: 6,
            },
          ],
        };
      },
    }),
    fournisseur({
      id: "code_write_time",
      title: "server:metrics.title.code_write_time",
      type: "line",
      width: "1/2",
      eventTypes: ["code_write_time"],
      getData: async (c) => {
        const rows = await hourlyAverage(c.base, "code_write_time", 2, false);
        return {
          labels: rows.map((r) => r[0]),
          datasets: [
            lineSeries(
              t("server:metrics.series.seconds_per_file"),
              rows.map((r) => floatOrNull(r[1])),
              "#10b981",
              "rgba(16,185,129,0.1)",
              4,
            ),
          ],
        };
      },
    }),
    fournisseur({
      id: "chats_per_day",
      title: "server:metrics.title.chats_per_day",
      type: "line",
      width: "1/2",
      eventTypes: ["new_chat"],
      getData: (c) =>
        dailyChart(c.base, "new_chat", t("server:metrics.series.new_chats"), "99,102,241", 7, "line"),
    }),
    fournisseur({
      id: "messages_per_day",
      title: "server:metrics.title.messages_per_day",
      type: "bar",
      width: "1/2",
      eventTypes: ["message_sent"],
      getData: (c) => dailyChart(c.base, "message_sent", t("server:metrics.series.messages"), "99,102,241"),
    }),
    fournisseur({
      id: "sandbox_writes_history",
      title: "server:metrics.title.sandbox_writes_history",
      type: "bar",
      width: "1/2",
      eventTypes: ["sandbox_write"],
      getData: (c) => dailyChart(c.base, "sandbox_write", t("server:metrics.series.files"), "16,185,129"),
    }),
    fournisseur({
      id: "sandbox_writes_ext",
      title: "server:metrics.title.sandbox_writes_ext",
      type: "doughnut",
      width: "1/4",
      eventTypes: ["sandbox_write"],
      getData: async (c) => {
        const ext = jsonGet("tags_json", "ext", c.base.dialecte);
        const rows = await c.base.valeurs(
          `SELECT ${ext} as e, COUNT(*) as c
                FROM metric_events WHERE event_type='sandbox_write' AND created_at>?
                AND ${ext} IS NOT NULL GROUP BY e ORDER BY c DESC LIMIT 8`,
          [maintenant() - 604800],
        );
        return {
          labels: rows.map((r) =>
            storedLabel(r[0], "") ? "." + storedLabel(r[0], "") : t("server:metrics.series.other_extension"),
          ),
          datasets: [
            {
              data: rows.map((r) => storedCount(r[1], "chart count")),
              backgroundColor: EXTENSION_COLORS.slice(0, rows.length),
            },
          ],
        };
      },
    }),
    fournisseur({
      id: "sandbox_writes_user",
      title: "server:metrics.title.sandbox_writes_user",
      type: "bar",
      width: "1/2",
      eventTypes: ["sandbox_write"],
      getData: async (c) => {
        const user = jsonGet("tags_json", "user", c.base.dialecte);
        const rows = await c.base.valeurs(
          `SELECT ${user} as u, COUNT(*) as c
                FROM metric_events WHERE event_type='sandbox_write' AND created_at>?
                AND ${user} IS NOT NULL GROUP BY u ORDER BY c DESC LIMIT 10`,
          [maintenant() - 604800],
        );
        return {
          labels: rows.map((r) => r[0]),
          datasets: [
            {
              label: t("server:metrics.series.files"),
              data: rows.map((r) => storedCount(r[1], "chart count")),
              backgroundColor: USER_COLORS.slice(0, rows.length),
              borderRadius: 4,
            },
          ],
        };
      },
    }),
    fournisseur({
      id: "logins_per_day",
      title: "server:metrics.title.logins_per_day",
      type: "bar",
      width: "1/2",
      eventTypes: ["user_login"],
      getData: (c) => dailyChart(c.base, "user_login", t("server:metrics.series.logins"), "59,130,246"),
    }),
    fournisseur({
      id: "active_users_day",
      title: "server:metrics.title.active_users_day",
      type: "line",
      width: "1/2",
      eventTypes: ["message_sent"],
      getData: async (c) => {
        const user = jsonGet("tags_json", "user", c.base.dialecte);
        const rows = await c.base.valeurs(
          `SELECT ${localStrftime("%Y-%m-%d", "created_at", c.base.dialecte)} as d,
                COUNT(DISTINCT ${user}) as c
                FROM metric_events WHERE event_type='message_sent' AND created_at>?
                AND ${user} IS NOT NULL GROUP BY d ORDER BY MIN(created_at) ASC`,
          [maintenant() - 604800],
        );
        return {
          labels: rows.map((r) => bucketLabel(storedLabel(r[0], ""))),
          datasets: [
            lineSeries(
              t("server:metrics.series.active"),
              rows.map((r) => storedCount(r[1], "chart count")),
              "#10b981",
              "rgba(16,185,129,0.1)",
              4,
            ),
          ],
        };
      },
    }),
    fournisseur({
      id: "tools_usage",
      title: "server:metrics.title.tools_usage",
      type: "doughnut",
      width: "1/4",
      eventTypes: ["tool_call"],
      getData: async (c) => {
        const rows = await c.base.valeurs(
          `SELECT ${jsonGet("tags_json", "tool", c.base.dialecte)} as t, COUNT(*) as c
                FROM metric_events WHERE event_type='tool_call' AND created_at>? GROUP BY t ORDER BY c DESC LIMIT 6`,
          [maintenant() - 604800],
        );
        return {
          labels: rows.map((r) => storedLabel(r[0], "?")),
          datasets: [
            {
              data: rows.map((r) => storedCount(r[1], "chart count")),
              backgroundColor: ["#ef4444", "#f97316", "#f59e0b", "#84cc16", "#06b6d4", "#8b5cf6"],
            },
          ],
        };
      },
    }),
    fournisseur({
      id: "messages_history_30d",
      title: "server:metrics.title.messages_history_30d",
      type: "line",
      width: "1/2",
      eventTypes: ["message_sent"],
      getData: async (c) => {
        const rows = await c.base.valeurs(
          `SELECT ${localStrftime("%Y-%m-%d", "created_at", c.base.dialecte)} as d, COUNT(*) as c
                FROM metric_events WHERE event_type='message_sent' AND created_at>?
                GROUP BY d ORDER BY MIN(created_at) ASC`,
          [maintenant() - 30 * 86400],
        );
        return {
          labels: rows.map((r) => bucketLabel(storedLabel(r[0], ""))),
          datasets: [
            lineSeries(
              t("server:metrics.series.messages"),
              rows.map((r) => storedCount(r[1], "chart count")),
              "#3b82f6",
              "rgba(59,130,246,0.1)",
              3,
            ),
          ],
        };
      },
    }),
    fournisseur({
      id: "chat_lifecycle",
      title: "server:metrics.title.chat_lifecycle",
      type: "line",
      width: "1/2",
      eventTypes: ["new_chat"],
      getData: async (c) => {
        const cutoff = maintenant() - 30 * 86400;
        const created = new Map<string, unknown>();
        for (const r of await c.base.valeurs(
          `SELECT ${localStrftime("%Y-%m-%d", "created_at", c.base.dialecte)} as d, COUNT(*) as c
                FROM metric_events WHERE event_type='new_chat' AND created_at>?
                GROUP BY d ORDER BY MIN(created_at) ASC`,
          [cutoff],
        ))
          created.set(storedLabel(r[0], ""), storedCount(r[1], "chart count"));
        const archived = new Map<string, unknown>();
        try {
          for (const r of await c.base.valeurs(
            `SELECT ${localStrftime("%Y-%m-%d", "archived_at", c.base.dialecte)} as d, COUNT(*) as c
                    FROM chats WHERE archived=1 AND archived_at IS NOT NULL AND archived_at>?
                    GROUP BY d ORDER BY MIN(archived_at) ASC`,
            [cutoff],
          ))
            archived.set(storedLabel(r[0], ""), storedCount(r[1], "chart count"));
        } catch {
          archived.clear();
        }
        const labels = [...new Set([...created.keys(), ...archived.keys()])].sort();
        return {
          labels: labels.map(bucketLabel),
          datasets: [
            {
              label: t("server:metrics.series.created"),
              data: labels.map((d) => created.get(d) ?? 0),
              borderColor: "#10b981",
              backgroundColor: "rgba(16,185,129,0.1)",
              tension: 0.4,
              fill: true,
              borderWidth: 2,
              pointRadius: 3,
            },
            {
              label: t("server:metrics.series.archived"),
              data: labels.map((d) => archived.get(d) ?? 0),
              borderColor: "#94a3b8",
              backgroundColor: "rgba(148,163,184,0.1)",
              tension: 0.4,
              fill: false,
              borderWidth: 2,
              pointRadius: 3,
            },
          ],
        };
      },
    }),
    fournisseur({
      id: "storage_breakdown",
      title: "server:metrics.title.storage_breakdown",
      type: "doughnut",
      width: "1/4",
      sansPeriode: true,
      getData: async (c) => {
        const size = async (dir: string): Promise<number> =>
          (await bestEffort("[observability] storage size widget", () => c.systeme.tailleDossier(dir))) ?? 0;
        const folders = await Promise.all([config.SANDBOX_DIR, dirname(sharedLogPath())].map(size));
        return {
          labels: [
            t("server:metrics.series.database"),
            t("server:metrics.series.sandboxes"),
            t("server:metrics.series.logs"),
          ],
          datasets: [
            {
              data: [c.systeme.tailleBase(), ...folders].map((n) => Number(fixedText(n / MB, 2))),
              backgroundColor: ["#06b6d4", "#f97316", "#94a3b8"],
              label: t("server:metrics.unit.mb"),
            },
          ],
        };
      },
    }),
  ];
}
