// SPDX-License-Identifier: MIT
/** apps/core/src/observability/providers/engine.ts — legacy dashboard widgets: activity, volume, performance, system and charts. */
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
import type { PointSysteme } from "../moniteur";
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
  tile,
} from "./base";
import type { ContexteMetriques, Fournisseur, Reading } from "./base";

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
function sizeValue(n: number): Reading {
  if (n >= GB) return { value: decimals(n / GB, 2), unit: t("server:metrics.unit.gb") };
  if (n >= MB) return { value: fixedText(n / MB, 0), unit: t("server:metrics.unit.mb") };
  return { value: fixedText(n / 1024, 0), unit: t("server:metrics.unit.kb") };
}

/** GB used of a resource out of its total, red from 80 %. */
function usedValue(r: { used: number; total: number; percent: number }): Reading {
  return {
    value: decimals(r.used / GB),
    unit: t("server:metrics.unit.of_gb", { total: decimals(r.total / GB) }),
    ...(r.percent < 80 ? {} : { color: "red" }),
    state: fillState(r.percent),
  };
}

function lineSeries(
  label: string,
  data: unknown[],
  borderColor: string,
  backgroundColor: string,
  pointRadius: number,
  fill = true,
): Dict {
  return { label, data, borderColor, backgroundColor, tension: 0.4, fill, borderWidth: 2, pointRadius };
}

/** The background monitor's history (10 min), one line per measure. */
function liveChart(
  c: ContexteMetriques,
  series: readonly (readonly [
    label: string,
    measure: keyof PointSysteme,
    hex: string,
    rgb: string,
    fill: boolean,
  ])[],
): Dict {
  const h = [...c.historique()];
  return {
    labels: h.map((p) => p.time),
    datasets: series.map(([label, measure, hex, rgb, fill]) => ({
      label,
      data: h.map((p) => p[measure]),
      borderColor: hex,
      backgroundColor: `rgba(${rgb},0.08)`,
      borderWidth: 2,
      tension: 0.4,
      fill,
      pointRadius: 0,
    })),
  };
}

/** `_proc_trend_chart`: MAX per hour (the worst process), old and new samples merged, chronological order. */
async function procTrendChart(
  x: Executeur,
  series: readonly (readonly [string, string, string, boolean])[],
): Promise<Dict> {
  const bucket = localStrftime("%Y-%m-%d %H", "created_at", x.dialecte);
  const datasets: Dict[] = [];
  let labels: unknown[] = [];
  const since = maintenant() - 7 * 86400;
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
    const data = rows.map((r) => storedAmount(r[1], "chart value"));
    datasets.push(lineSeries(label, data, `rgb(${color})`, `rgba(${color},0.1)`, 0, fill));
  }
  return { labels, datasets };
}

/** Events of a type per day since an instant, in chronological order. */
async function dailyCounts(x: Executeur, eventType: string, since: number): Promise<[string, number][]> {
  const rows = await x.valeurs(
    `SELECT ${localStrftime("%Y-%m-%d", "created_at", x.dialecte)} as d, COUNT(*) as c
            FROM metric_events WHERE event_type=? AND created_at>? GROUP BY d ORDER BY MIN(created_at) ASC`,
    [eventType, since],
  );
  return rows.map((r) => [storedLabel(r[0], ""), storedCount(r[1], "chart count")]);
}

/** `_daily_chart`: count per day over 7 days, as bars or a line. */
async function dailyChart(
  x: Executeur,
  eventType: string,
  label: string,
  color: string,
  chartType: "bar" | "line" = "bar",
): Promise<Dict> {
  const rows = await dailyCounts(x, eventType, maintenant() - 7 * 86400);
  const data = rows.map(([, n]) => n);
  const series =
    chartType === "bar"
      ? { label, data, backgroundColor: `rgba(${color},0.7)`, borderRadius: 4 }
      : lineSeries(label, data, `rgb(${color})`, `rgba(${color},0.1)`, 4);
  return { labels: rows.map(([day]) => bucketLabel(day)), datasets: [series] };
}

/** Hourly average (folded over 24 h) of an event type, rounded to `digits`, as the line `series` draws. */
async function hourlyChart(
  x: Executeur,
  eventType: string,
  digits: number,
  positiveOnly: boolean,
  series: (data: unknown[]) => Dict,
): Promise<Dict> {
  const rows = await x.valeurs(
    `SELECT ${localStrftime("%H:00", "created_at", x.dialecte)} as h, ${roundSql("AVG(value)", digits, x.dialecte)} as v
                FROM metric_events WHERE event_type='${eventType}' AND created_at>?${positiveOnly ? " AND value>0" : ""} GROUP BY h ORDER BY h ASC`,
    [maintenant() - 86400],
  );
  return { labels: rows.map((r) => r[0]), datasets: [series(rows.map((r) => floatOrNull(r[1])))] };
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

/** Widgets of this file, in the registration order of the registry. */
export function engineProviders(): Fournisseur[] {
  return [
    tile({
      id: "kpi_users",
      title: "server:metrics.title.kpi_users",
      icon: "ph-users",
      color: "blue",
      category: "activity",
      read: async (c) => ({
        value: await countRows(c.base, "SELECT COUNT(*) FROM users"),
        unit: t("server:metrics.unit.accounts"),
      }),
    }),
    tile({
      id: "kpi_dau",
      title: "server:metrics.title.kpi_dau",
      icon: "ph-user-circle",
      color: "emerald",
      category: "activity",
      eventTypes: ["message_sent"],
      read: async (c, hours) => ({
        value: await distinctUsers(c.base, hours),
        unit: t("server:metrics.unit.active_over", { period: scopeLabel(hours) }),
      }),
    }),
    tile({
      id: "kpi_wau",
      title: "server:metrics.title.kpi_wau",
      icon: "ph-users-three",
      color: "emerald",
      category: "activity",
      eventTypes: ["message_sent"],
      read: async (c) => ({
        value: await distinctUsers(c.base, 24 * 7),
        unit: t("server:metrics.unit.users_7d"),
      }),
    }),
    tile({
      id: "kpi_mau",
      title: "server:metrics.title.kpi_mau",
      icon: "ph-users-four",
      color: "emerald",
      category: "activity",
      eventTypes: ["message_sent"],
      read: async (c) => ({
        value: await distinctUsers(c.base, 24 * 30),
        unit: t("server:metrics.unit.users_30d"),
      }),
    }),
    tile({
      id: "kpi_chats",
      title: "server:metrics.title.kpi_chats",
      icon: "ph-chat-dots",
      color: "purple",
      category: "activity",
      read: async (c) => ({
        value: await countRows(c.base, "SELECT COUNT(*) FROM chats WHERE archived=0"),
        unit: t("server:metrics.unit.active_chats"),
      }),
    }),
    tile({
      id: "kpi_new_chats",
      title: "server:metrics.title.kpi_new_chats",
      icon: "ph-plus-circle",
      color: "violet",
      category: "activity",
      eventTypes: ["new_chat"],
      read: async (c) => ({
        value: await countMetric(c.base, "new_chat"),
        unit: t("server:metrics.unit.chats_24h"),
      }),
    }),
    tile({
      id: "kpi_logins",
      title: "server:metrics.title.kpi_logins",
      icon: "ph-sign-in",
      color: "blue",
      category: "activity",
      eventTypes: ["user_login"],
      read: async (c) => ({
        value: await countMetric(c.base, "user_login"),
        unit: t("server:metrics.unit.logins_24h"),
      }),
    }),
    tile({
      id: "kpi_groups",
      title: "server:metrics.title.kpi_groups",
      icon: "ph-users-three",
      color: "teal",
      category: "activity",
      read: async (c) => {
        let n: number;
        try {
          n = await countRows(c.base, 'SELECT COUNT(*) FROM "groups"');
        } catch {
          n = 0;
        }
        return { value: n, unit: t("server:metrics.unit.groups") };
      },
    }),
    tile({
      id: "kpi_archived",
      title: "server:metrics.title.kpi_archived",
      icon: "ph-archive",
      color: "slate",
      category: "activity",
      read: async (c) => ({
        value: await countRows(c.base, "SELECT COUNT(*) FROM chats WHERE archived=1"),
        unit: t("server:metrics.unit.archived"),
      }),
    }),
    tile({
      id: "kpi_messages",
      title: "server:metrics.title.kpi_messages",
      icon: "ph-chat-text",
      color: "sky",
      category: "volume",
      eventTypes: ["message_sent"],
      read: async (c, hours) => ({
        value: await countMetric(c.base, "message_sent", hours),
        unit: t("server:metrics.unit.messages_over", { period: scopeLabel(hours) }),
      }),
    }),
    tile({
      id: "kpi_avg_msgs_per_chat",
      title: "server:metrics.title.kpi_avg_msgs_per_chat",
      icon: "ph-conversation",
      color: "sky",
      category: "volume",
      eventTypes: ["message_sent", "new_chat"],
      read: async (c) => {
        let average: unknown;
        try {
          const column = c.base.dialecte === "postgres" ? "messages_json::json" : "messages_json";
          const [r] = await c.base.valeurs(`SELECT AVG(json_array_length(${column})) FROM chats`);
          const v = r?.[0];
          average = typeof v === "number" && v ? Number(fixedText(v, 1)) : 0;
        } catch {
          average = 0;
        }
        return { value: average, unit: t("server:metrics.unit.messages_per_chat") };
      },
    }),
    tile({
      id: "kpi_sandbox_writes",
      title: "server:metrics.title.kpi_sandbox_writes",
      icon: "ph-file-code",
      color: "emerald",
      category: "volume",
      eventTypes: ["sandbox_write"],
      read: async (c) => ({
        value: await countMetric(c.base, "sandbox_write"),
        unit: t("server:metrics.unit.files_24h"),
      }),
    }),
    tile({
      id: "kpi_tool_calls",
      title: "server:metrics.title.kpi_tool_calls",
      icon: "ph-wrench",
      color: "amber",
      category: "volume",
      eventTypes: ["tool_call"],
      read: async (c) => ({
        value: await countMetric(c.base, "tool_call"),
        unit: t("server:metrics.unit.calls_24h"),
      }),
    }),
    tile({
      id: "kpi_model_loads",
      title: "server:metrics.title.kpi_model_loads",
      icon: "ph-upload",
      color: "blue",
      category: "volume",
      eventTypes: ["model_load"],
      read: async (c) => ({
        value: await countMetric(c.base, "model_load"),
        unit: t("server:metrics.unit.loads_24h"),
      }),
    }),
    tile({
      id: "kpi_total_messages",
      title: "server:metrics.title.kpi_total_messages",
      icon: "ph-chats",
      color: "emerald",
      category: "volume",
      eventTypes: ["message_sent"],
      read: async (c) => {
        const n = await countRows(
          c.base,
          "SELECT COUNT(*) FROM metric_events WHERE event_type='message_sent'",
        );
        return {
          value: n >= 1000 ? `${decimals(n / 1000)}k` : String(n),
          unit: t("server:metrics.unit.messages"),
        };
      },
    }),
    tile({
      id: "kpi_avg_tps",
      title: "server:metrics.title.kpi_avg_tps",
      icon: "ph-speedometer",
      color: "orange",
      category: "performance",
      eventTypes: ["write_tps"],
      read: async (c, hours) => ({
        value: await avgMetric(c.base, "write_tps", hours),
        unit: t("server:metrics.unit.tokens_per_second"),
        detail: t("server:metrics.detail.average_over", { period: scopeLabel(hours) }),
      }),
    }),
    tile({
      id: "kpi_latency",
      title: "server:metrics.title.kpi_latency",
      icon: "ph-timer",
      color: "rose",
      category: "performance",
      eventTypes: ["llm_latency"],
      read: async (c) => ({
        value: await avgMetric(c.base, "llm_latency"),
        unit: t("server:metrics.unit.seconds_per_answer"),
      }),
    }),
    tile({
      id: "kpi_latency_p95",
      title: "server:metrics.title.kpi_latency_p95",
      icon: "ph-arrow-up-right",
      color: "rose",
      category: "performance",
      eventTypes: ["llm_latency"],
      read: async (c, hours) => ({
        value: await percentileMetric(c.base, "llm_latency", hours, 95),
        unit: t("server:metrics.unit.seconds_p95"),
        detail: t("server:metrics.detail.over", { period: scopeLabel(hours) }),
      }),
    }),
    tile({
      id: "kpi_latency_p99",
      title: "server:metrics.title.kpi_latency_p99",
      icon: "ph-warning",
      color: "red",
      category: "performance",
      eventTypes: ["llm_latency"],
      read: async (c) => ({
        value: await percentileMetric(c.base, "llm_latency", 24, 99),
        unit: t("server:metrics.unit.seconds_p99"),
      }),
    }),
    tile({
      id: "kpi_kv_prefix_reuse",
      title: "server:metrics.title.kpi_kv_prefix_reuse",
      icon: "ph-recycle",
      color: "emerald",
      category: "performance",
      purgeSpec: null,
      read: async (c, hours) => {
        const [row] = await c.base.valeurs(
          "SELECT COALESCE(SUM(cache_reported_calls), 0), COALESCE(SUM(cache_hit_calls), 0) FROM usage_events WHERE ts > ?",
          [maintenant() - hours * 3600],
        );
        const [requests, hits] = [
          storedCount(row?.[0], "cache requests"),
          storedCount(row?.[1], "cache hits"),
        ];
        if (!requests)
          return {
            value: "—",
            unit: t("server:metrics.unit.no_request"),
            color: "slate",
            detail: t("server:metrics.detail.over", { period: scopeLabel(hours) }),
          };
        return {
          value: percent(Number(fixedText((100.0 * hits) / requests, 1))),
          unit: t("server:metrics.unit.of_requests"),
          detail: t("server:metrics.detail.requests_measured", { hits, requests, period: scopeLabel(hours) }),
        };
      },
    }),
    tile({
      id: "kpi_top_model",
      title: "server:metrics.title.kpi_top_model",
      icon: "ph-robot",
      color: "indigo",
      category: "performance",
      read: async (c, _hours, asked) => {
        const hours = asked ? Math.trunc(asked) : 24;
        const [row] = await c.base.valeurs(
          `SELECT model, COUNT(*) AS c FROM usage_events
                   WHERE ts > ? AND model <> ''
                   GROUP BY model ORDER BY c DESC, model LIMIT 1`,
          [maintenant() - hours * 3600],
        );
        const raw = storedLabel(row?.[0], "");
        const name = raw ? (raw.split("/").pop() ?? "") : "—";
        return { value: nomCourt(name), unit: t("server:metrics.unit.top_model") };
      },
    }),
    tile({
      id: "kpi_llm_status",
      ttlMs: 5_000,
      sansPeriode: true,
      title: "server:metrics.title.kpi_llm_status",
      icon: "ph-hard-drives",
      color: "emerald",
      category: "performance",
      read: async (c) => {
        try {
          const h = await c.santeLlm();
          if (h["server_reachable"] !== true)
            return {
              value: t("server:metrics.value.offline"),
              unit: t("server:metrics.unit.server"),
              color: "red",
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
          return { value: nomCourt(name), unit: Object.hasOwn(h, "status") ? h["status"] : "ok" };
        } catch (e) {
          warnThrottled("[observability] llm server widget", e);
          return {
            value: t("server:metrics.status.error"),
            unit: t("server:metrics.unit.server"),
            color: "red",
            state: "danger",
          };
        }
      },
    }),
    tile({
      id: "kpi_disk",
      ttlMs: 5_000,
      sansPeriode: true,
      title: "server:metrics.title.kpi_disk",
      icon: "ph-hard-drive",
      color: "amber",
      category: "system",
      read: async (c) => usedValue(c.systeme.diskUsage("/")),
    }),
    tile({
      id: "kpi_ram",
      ttlMs: 5_000,
      sansPeriode: true,
      title: "server:metrics.title.kpi_ram",
      icon: "ph-memory",
      color: "purple",
      category: "system",
      read: async (c) => usedValue(c.systeme.virtualMemory()),
    }),
    tile({
      id: "kpi_db_size",
      ttlMs: 5_000,
      sansPeriode: true,
      title: "server:metrics.title.kpi_db_size",
      icon: "ph-database",
      color: "cyan",
      category: "system",
      read: async (c) => sizeValue(c.systeme.tailleBase()),
    }),
    tile({
      id: "kpi_sandbox_storage",
      ttlMs: 5_000,
      sansPeriode: true,
      title: "server:metrics.title.kpi_sandbox_storage",
      icon: "ph-folder",
      color: "orange",
      category: "system",
      read: async (c) => {
        let n: number;
        try {
          n = await c.systeme.tailleDossier(config.SANDBOX_DIR);
        } catch {
          n = 0;
        }
        return sizeValue(n);
      },
    }),
    tile({
      id: "kpi_uptime",
      ttlMs: 5_000,
      sansPeriode: true,
      title: "server:metrics.title.kpi_uptime",
      icon: "ph-clock-clockwise",
      color: "teal",
      category: "system",
      read: async (c) => {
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
          return { value: label, unit: t("server:metrics.unit.since_startup") };
        } catch (e) {
          warnThrottled("[observability] uptime widget", e);
          return { value: "—", unit: t("server:metrics.unit.since_startup"), color: "slate" };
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
          ...liveChart(c, [
            [t("server:metrics.series.cpu"), "cpu", "#3b82f6", "59,130,246", true],
            [t("server:metrics.series.ram"), "ram", "#8b5cf6", "139,92,246", true],
          ]),
        };
      },
    }),
    fournisseur({
      id: "disk_io",
      title: "server:metrics.title.disk_io",
      type: "line",
      width: "full",
      ttlMs: 1000,
      getData: async (c) =>
        liveChart(c, [
          [t("server:metrics.series.disk_read"), "disk_read", "#10b981", "16,185,129", true],
          [t("server:metrics.series.disk_write"), "disk_write", "#ef4444", "239,68,68", true],
        ]),
    }),
    fournisseur({
      id: "proc_live",
      title: "server:metrics.title.proc_live",
      type: "line",
      width: "full",
      category: "system",
      ttlMs: 1000,
      getData: async (c) =>
        liveChart(c, [
          [t("server:metrics.series.rss"), "rss_mb", "#8b5cf6", "139,92,246", true],
          [t("server:metrics.series.open_fds"), "num_fds", "#f59e0b", "245,158,11", false],
          [t("server:metrics.series.threads"), "num_threads", "#10b981", "16,185,129", false],
        ]),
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
      getData: (c) =>
        hourlyChart(c.base, "write_tps", 1, true, (data) =>
          lineSeries(t("server:metrics.series.average_speed"), data, "#f97316", "rgba(249,115,22,0.1)", 3),
        ),
    }),
    fournisseur({
      id: "llm_latency_history",
      title: "server:metrics.title.llm_latency_history",
      type: "line",
      width: "1/2",
      eventTypes: ["llm_latency"],
      getData: (c) =>
        hourlyChart(c.base, "llm_latency", 2, true, (data) =>
          lineSeries(t("server:metrics.series.latency"), data, "#ec4899", "rgba(236,72,153,0.1)", 3),
        ),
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
      getData: (c) =>
        hourlyChart(c.base, "code_write_time", 2, false, (data) =>
          lineSeries(t("server:metrics.series.seconds_per_file"), data, "#10b981", "rgba(16,185,129,0.1)", 4),
        ),
    }),
    fournisseur({
      id: "chats_per_day",
      title: "server:metrics.title.chats_per_day",
      type: "line",
      width: "1/2",
      eventTypes: ["new_chat"],
      getData: (c) =>
        dailyChart(c.base, "new_chat", t("server:metrics.series.new_chats"), "99,102,241", "line"),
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
        const rows = await dailyCounts(c.base, "message_sent", maintenant() - 30 * 86400);
        return {
          labels: rows.map(([day]) => bucketLabel(day)),
          datasets: [
            lineSeries(
              t("server:metrics.series.messages"),
              rows.map(([, n]) => n),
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
        const created = new Map(await dailyCounts(c.base, "new_chat", cutoff));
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
            lineSeries(
              t("server:metrics.series.created"),
              labels.map((d) => created.get(d) ?? 0),
              "#10b981",
              "rgba(16,185,129,0.1)",
              3,
            ),
            lineSeries(
              t("server:metrics.series.archived"),
              labels.map((d) => archived.get(d) ?? 0),
              "#94a3b8",
              "rgba(148,163,184,0.1)",
              3,
              false,
            ),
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
