// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/metrics.ts — console › Monitoring › Metrics: dynamic dashboard (widgets, Chart.js charts), refresh rates, widget visibility, purge and export. */
import type { Chart as ChartJs, ChartOptions } from "chart.js";
import { shallowRef } from "vue";
import type { Ref } from "vue";

import { formatNumber } from "../../platform/format";
import type { ApiResult } from "../../platform/http/result";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { ensureVendor } from "../../platform/vendor";
import { reducedMotion } from "../../utils/dom";
import { isObject, asObjectArray, asObject } from "../../utils/json-read";
import { objectSchema, reportFailure, reportReadFailure } from "./failure";
import type { BaseAdmin } from "./state";
import { writePeriod, readPeriod, validPeriod } from "./period";
import { loadFailed, loadSucceeded } from "./load-tracking";
import { log } from "../../platform/log";

declare global {
  interface Window {
    Chart?: typeof ChartJs;
  }
}

interface WidgetMetrique {
  id: string;
  title: string;
  type: string;
  category?: string;
  default?: boolean;
  width?: number | string;
  purge?: { target?: string; event_types?: string[]; destructive?: boolean };
  [key: string]: unknown;
}

interface WidgetData {
  labels?: unknown[];
  datasets?: { label?: string; data?: unknown[]; [key: string]: unknown }[];
  error?: unknown;
  state?: string;
  value?: unknown;
  rows?: Record<string, unknown>[];
  columns?: { key: string; label: string; align?: string }[];
  detail?: string;
  unit?: string;
  icon?: string;
  html?: string;
  meta?: { timezone?: string; granularity?: string; horizontal?: boolean; [key: string]: unknown };
  [key: string]: unknown;
}

interface DashboardData {
  layout: WidgetMetrique[];
  data: Record<string, WidgetData>;
  [key: string]: unknown;
}

interface CategoryKpi {
  id: string;
  labelKey: TextKey;
  icon: string;
  color: string;
}

const AUTO_OPEN_KEY = "elpis_admin_auto_open";
const POLLING_KEY = "elpis_dashboard_poll_ms";
const LIVE_POLLING_KEY = "elpis_live_poll_ms";
const AUTO_KEY = "elpis_dashboard_auto";
// The server keeps a result at least 10 s and samples the system every 2 s: going faster shows nothing new.
const POLLING_STEP: readonly number[] = [5000, 10000, 15000, 30000, 60000];
const LIVE_STEP: readonly number[] = [2000, 3000, 5000, 10000];
const WIDGET_PREFS_KEY = "elpis_widget_prefs";
const MASKS_KEY = "elpis_hidden_widgets";
const WIDGETS_LIVE: readonly string[] = ["system_load", "disk_io", "proc_live"];

const KPI_CATEGORIES: readonly CategoryKpi[] = Object.freeze([
  { id: "activity", labelKey: "admin:metrics.category.activity", icon: "ph-users-three", color: "blue" },
  { id: "volume", labelKey: "admin:metrics.category.volume", icon: "ph-stack", color: "emerald" },
  { id: "performance", labelKey: "admin:metrics.category.performance", icon: "ph-gauge", color: "rose" },
  { id: "system", labelKey: "admin:metrics.category.system", icon: "ph-cpu", color: "amber" },
  { id: "general", labelKey: "admin:metrics.category.other", icon: "ph-circle", color: "slate" },
]);

const PURGE_LABELS: Readonly<Record<string, TextKey>> = Object.freeze({
  usage_events: "admin:metrics.purge.usage_events",
  metric_events: "admin:metrics.purge.metric_events",
  tool_call_metrics: "admin:metrics.purge.tool_call_metrics",
  editor_routine_runs: "admin:metrics.purge.editor_routine_runs",
});

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch (err) {
    log.debug("[admin-metriques] storage unreadable", err);
    return null;
  }
}
function writeStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch (err) {
    log.debug("[admin-metriques] storage not written", err);
  }
}

function readWidgetPrefs(): Record<string, boolean> {
  let prefs: Record<string, boolean>;
  try {
    const brut = asObject(JSON.parse(readStorage(WIDGET_PREFS_KEY) || "{}"));
    prefs = Object.fromEntries(Object.entries(brut).map(([k, v]) => [k, !!v]));
  } catch {
    prefs = {};
  }
  try {
    // The old list of hidden widgets becomes as many explicit "no", migrated only once.
    const previous: unknown = JSON.parse(readStorage(MASKS_KEY) || "null");
    if (Array.isArray(previous)) {
      for (const id of previous) if (typeof id === "string" && prefs[id] === undefined) prefs[id] = false;
      writeStorage(WIDGET_PREFS_KEY, JSON.stringify(prefs));
      localStorage.removeItem(MASKS_KEY);
    }
  } catch (err) {
    log.warn("[admin-metriques] widget prefs migration failed", err);
  }
  return prefs;
}

/** Duration in ms of a style.css motion token (`260ms`, `0.2s`), the fallback if missing. */
function tokenDuration(name: string, fallback: number): number {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const n = parseFloat(v);
  return Number.isFinite(n) ? (v.endsWith("ms") ? n : n * 1000) : fallback;
}

/** What the charts read from the data of a dashboard widget. */
type GraphData = Pick<WidgetData, "error" | "labels" | "datasets"> & {
  meta?: { timezone?: string; granularity?: string; horizontal?: unknown };
};

/** Text summary of a chart for screen readers (a canvas is mute). */
function chartDescription(title: string, d: GraphData | undefined): string {
  if (!d || d.error || !(d.labels && d.labels.length)) return t("admin:metrics.summary.no_data", { title });
  const fmt = (v: unknown): string => {
    const n = Number(v);
    return Number.isFinite(n) ? formatNumber(Math.round(n * 100) / 100) : String(v);
  };
  const series = (d.datasets ?? []).slice(0, 4);
  let parts: string[];
  if (d.labels.length <= 8) {
    parts = series.map(
      (ds) =>
        (ds.label && series.length > 1 ? t("admin:metrics.summary.series", { name: ds.label }) + " " : "") +
        d.labels!.map((l, i) => String(l) + " " + fmt((ds.data ?? [])[i])).join(", "),
    );
  } else {
    parts = series
      .map((ds) => {
        const vals = (ds.data ?? []).map(Number).filter(Number.isFinite);
        if (!vals.length) return "";
        return (
          (ds.label ? t("admin:metrics.summary.series", { name: ds.label }) + " " : "") +
          t("admin:metrics.summary.last_max", {
            last: fmt(vals[vals.length - 1]),
            max: fmt(Math.max(...vals)),
          })
        );
      })
      .filter(Boolean);
    parts.unshift(
      t("admin:metrics.summary.points", { count: d.labels.length, n: formatNumber(d.labels.length) }),
    );
  }
  return title + ". " + parts.join(" ; ");
}

/** Short labels of a dated axis: `MM-DD` per day; per hour, `MM-DD HH:MM` at the first point and at each new day, otherwise `HH:MM`; without granularity, as they are. */
function shortLabels(labels: readonly string[], granularity: string | undefined): string[] {
  if (!granularity) return [...labels];
  return labels.map((l, i) => {
    if (granularity === "day") return l.slice(5);
    const day = l.slice(0, 10);
    const hour = l.slice(11, 16);
    const previousDay = i > 0 ? (labels[i - 1] ?? "").slice(0, 10) : null;
    return i === 0 || day !== previousDay ? day.slice(5) + " " + hour : hour;
  });
}

/** Chart.js options of a dashboard chart (type, scales, legend, time zone): Metrics page. */
function chartOptions(widget: Pick<WidgetMetrique, "id" | "type">, data: GraphData): ChartOptions {
  const meta = data.meta ?? {};
  const options: Record<string, unknown> = {
    responsive: true,
    maintainAspectRatio: false,
    animation: reducedMotion() ? false : { duration: tokenDuration("--duree-longue", 260) },
    plugins: { legend: { display: widget.type !== "bar", position: "bottom" } },
  };
  const plugins = options["plugins"] as Record<string, unknown>;
  if (meta.granularity) {
    const labels = (data.labels ?? []).map(String);
    const short = shortLabels(labels, meta.granularity);
    options["scales"] = {
      x: {
        ticks: { autoSkip: true, maxRotation: 0, callback: (_v: unknown, i: number) => short[i] ?? "" },
      },
      y: { beginAtZero: true },
    };
    plugins["tooltip"] = {
      callbacks: {
        title: (items: { dataIndex: number }[]) =>
          items && items[0] ? (labels[items[0].dataIndex] ?? "") : "",
      },
    };
    if (meta.timezone) {
      plugins["subtitle"] = {
        display: true,
        text: t("admin:metrics.timezone_subtitle", { zone: meta.timezone }),
        position: "bottom",
        font: { size: 10 },
      };
    }
  }
  if (widget.id === "system_load") {
    options["scales"] = { y: { min: 0, max: 100 } };
    options["animation"] = { duration: 0 };
  }
  if (widget.id === "disk_io") {
    options["scales"] = { y: { min: 0, beginAtZero: true } };
    options["animation"] = { duration: 0 };
  }
  if (widget.id === "models_usage") {
    options["scales"] = {
      y: {
        type: "linear",
        position: "left",
        beginAtZero: true,
        title: { display: true, text: t("admin:metrics.chart.calls") },
      },
      y1: {
        type: "linear",
        position: "right",
        beginAtZero: true,
        title: { display: true, text: t("admin:metrics.chart.tokens") },
        grid: { drawOnChartArea: false },
      },
    };
    plugins["legend"] = { display: true, position: "bottom" };
  }
  if (widget.type === "bar_stacked") {
    const xPrec = asObject(asObject(options["scales"])["x"]);
    options["scales"] = {
      x: { ticks: { autoSkip: false, maxRotation: 0, font: { size: 10 } }, ...xPrec, stacked: true },
      y: { stacked: true, beginAtZero: true },
    };
    plugins["legend"] = { display: true, position: "bottom" };
    if (meta.horizontal) {
      options["indexAxis"] = "y";
      options["scales"] = {
        x: { stacked: true, beginAtZero: true },
        y: { stacked: true, ticks: { autoSkip: false, font: { size: 10 } } },
      };
    }
  }
  return options as ChartOptions;
}

/** Chart.js chart of a widget on `canvas`, with the Metrics page options; `null` until Chart.js is loaded (`ensureVendor("chart")`). */
function newGraph(
  canvas: HTMLCanvasElement,
  widget: Pick<WidgetMetrique, "id" | "type">,
  data: GraphData,
): ChartJs | null {
  const Builder = window.Chart;
  if (!Builder) return null;
  return new Builder(canvas, {
    type: (widget.type === "bar_stacked" ? "bar" : widget.type) as "bar",
    data: data as unknown as { datasets: [] },
    options: chartOptions(widget, data) as ChartOptions<"bar">,
  });
}

export function createMetrics(b: BaseAdmin) {
  const { vue, ctx, links, http } = b;
  const { computed, ref } = vue;
  const { showToast, openConfirm } = ctx;
  // Raw data: Chart.js receives it without Vue's proxy; each response replaces the whole object.
  const dashboardData: Ref<DashboardData> = shallowRef({ layout: [], data: {} });
  const instances: Record<string, ChartJs> = {};
  /** Data (JSON) handed to each chart: an unchanged series is not redrawn. */
  const signatures = new WeakMap<ChartJs, string>();
  // Chart creations and updates, one per frame: a refresh does not make a single long task.
  const jobs = new Map<string, () => void>();
  let image = 0;
  let pollingTimer: ReturnType<typeof setInterval> | null = null;
  let liveTimer: ReturnType<typeof setInterval> | null = null;
  let wantedPolling = false;
  let sequenceStats = 0;
  /** Dashboard load in flight: polling waits for its response instead of cancelling it. */
  const dashboardLoading = ref(false);
  /** Time (ms) of the last successful refresh, failure of the last one, period being changed. */
  const lastUpdate: Ref<number | null> = ref(null);
  const updateFailure = ref(false);
  const scopeLoading = ref(false);
  const refreshAuto = ref(readStorage(AUTO_KEY) !== "0");

  // ── Cadences ─────────────────────────────────────────────────────────────
  const storedCount = (key: string, valid: readonly number[], fallback: number): number => {
    const v = parseInt(readStorage(key) ?? "", 10);
    return valid.includes(v) ? v : fallback;
  };
  const dashboardPollMs = ref(storedCount(POLLING_KEY, POLLING_STEP, 15000));
  const livePollMs = ref(storedCount(LIVE_POLLING_KEY, LIVE_STEP, 3000));

  const pollLabel = (): string =>
    dashboardPollMs.value >= 60000
      ? dashboardPollMs.value / 60000 + " min"
      : dashboardPollMs.value / 1000 + " s";
  const livePollLabel = (): string =>
    livePollMs.value < 1000 ? livePollMs.value + " ms" : livePollMs.value / 1000 + " s";
  function setPollInterval(ms: number): void {
    if (!POLLING_STEP.includes(ms)) return;
    dashboardPollMs.value = ms;
    writeStorage(POLLING_KEY, String(ms));
    if (pollingTimer) {
      clearInterval(pollingTimer);
      pollingTimer = null;
      armPolling();
    }
  }
  function setLiveInterval(ms: number): void {
    if (!LIVE_STEP.includes(ms)) return;
    livePollMs.value = ms;
    writeStorage(LIVE_POLLING_KEY, String(ms));
    if (liveTimer) {
      stopLivePolling();
      startLivePolling();
    }
  }
  const decaler = (step: readonly number[], current: number, sens: -1 | 1): number | undefined => {
    const i = step.indexOf(current);
    if (sens < 0) return i > 0 ? step[i - 1] : undefined;
    return i >= 0 && i < step.length - 1 ? step[i + 1] : undefined;
  };
  const pollFaster = (): void => {
    const v = decaler(POLLING_STEP, dashboardPollMs.value, -1);
    if (v !== undefined) setPollInterval(v);
  };
  const pollSlower = (): void => {
    const v = decaler(POLLING_STEP, dashboardPollMs.value, 1);
    if (v !== undefined) setPollInterval(v);
  };
  const liveFaster = (): void => {
    const v = decaler(LIVE_STEP, livePollMs.value, -1);
    if (v !== undefined) setLiveInterval(v);
  };
  const liveSlower = (): void => {
    const v = decaler(LIVE_STEP, livePollMs.value, 1);
    if (v !== undefined) setLiveInterval(v);
  };

  // ── Automatic opening of the console after sign-in ──────────────────
  const adminAutoOpen = ref(!(readStorage(AUTO_OPEN_KEY) === "0" || readStorage(AUTO_OPEN_KEY) === "false"));
  function toggleAdminAutoOpen(): void {
    adminAutoOpen.value = !adminAutoOpen.value;
    writeStorage(AUTO_OPEN_KEY, adminAutoOpen.value ? "1" : "0");
    showToast(adminAutoOpen.value ? t("admin:metrics.auto_open_console") : t("admin:metrics.auto_open_chat"));
  }

  // ── Scope and visibility of the widgets ─────────────────────────────────────
  const dashboardScope = ref(readPeriod());
  function setDashboardScope(hours: number): void {
    if (validPeriod(hours) !== hours) return;
    dashboardScope.value = hours;
    writePeriod(hours);
    scopeLoading.value = true;
    void loadAdminStats();
  }

  const widgetPrefs: Ref<Record<string, boolean>> = ref(readWidgetPrefs());
  const defaultWidget = (id: string): boolean => {
    const w = dashboardData.value.layout.find((l) => l.id === id);
    return w ? w.default !== false : false;
  };
  const isWidgetVisible = (id: string): boolean => {
    const pref = widgetPrefs.value[id];
    return pref === undefined ? defaultWidget(id) : !!pref;
  };
  /** A hidden chart widget destroys its Chart.js instance; shown again, it is recreated at the next tick. */
  function toggleWidgetVisibility(id: string): void {
    const wasVisible = isWidgetVisible(id);
    const next = !wasVisible;
    if (next === defaultWidget(id)) delete widgetPrefs.value[id];
    else widgetPrefs.value[id] = next;
    widgetPrefs.value = { ...widgetPrefs.value };
    writeStorage(WIDGET_PREFS_KEY, JSON.stringify(widgetPrefs.value));
    if (wasVisible) destroy(id);
    else void loadWidgets([id]);
  }
  function resetWidgetPrefs(): void {
    const before = new Set(dashboardData.value.layout.filter((w) => isWidgetVisible(w.id)).map((w) => w.id));
    widgetPrefs.value = {};
    try {
      localStorage.removeItem(WIDGET_PREFS_KEY);
    } catch (err) {
      log.debug("[admin-metriques] prefs not cleared", err);
    }
    destroyAllCharts();
    const missing = dashboardData.value.layout
      .map((w) => w.id)
      .filter((id) => isWidgetVisible(id) && (!before.has(id) || !(id in dashboardData.value.data)));
    if (missing.length) void loadWidgets(missing);
    void ctx.nextTick().then(renderDynamicDashboard);
    showToast(t("admin:metrics.toast.default_restored"));
  }

  const kpisInCategory = (catId: string): WidgetMetrique[] =>
    dashboardData.value.layout.filter(
      (w) => w.type === "value" && isWidgetVisible(w.id) && (w.category || "general") === catId,
    );
  const chartsInCategory = (catId: string): WidgetMetrique[] =>
    dashboardData.value.layout.filter(
      (w) => w.type !== "value" && isWidgetVisible(w.id) && (w.category || "general") === catId,
    );
  const kpiGroups = computed(() =>
    KPI_CATEGORIES.map((c) => ({ id: c.id, label: t(c.labelKey), items: kpisInCategory(c.id) })).filter(
      (g) => g.items.length,
    ),
  );
  const chartGroups = computed(() =>
    KPI_CATEGORIES.map((c) => ({ id: c.id, label: t(c.labelKey), items: chartsInCategory(c.id) })).filter(
      (g) => g.items.length,
    ),
  );
  try {
    localStorage.removeItem("elpis_metrics_subtab");
  } catch (err) {
    log.debug("[admin-metriques] subtab key not cleared", err);
  }

  /** State of an indicator: the server sets `state` only on an abnormal value. */
  function kpiState(id: string): "" | "warn" | "danger" {
    const s = dashboardData.value.data[id]?.state;
    return s === "danger" || s === "warn" ? s : "";
  }

  const chartSummary = (widget: WidgetMetrique): string =>
    chartDescription(widget.title, dashboardData.value.data[widget.id]);

  const allWidgetsList = (): {
    id: string;
    title: string;
    type: string;
    category: string;
    isDefault: boolean;
    visible: boolean;
  }[] =>
    dashboardData.value.layout.map((w) => ({
      id: w.id,
      title: w.title,
      type: w.type,
      category: w.category || "general",
      isDefault: w.default !== false,
      visible: isWidgetVisible(w.id),
    }));

  // ── Metrics reset ───────────────────────────────────────
  /** Two steps: the exact volume is announced (`dry_run`), then the deletion is confirmed. */
  async function purge(
    body: Record<string, unknown>,
    title: string,
    warning: string,
    typedWord?: string,
  ): Promise<boolean> {
    const probe = await http.request(
      "/api/admin/metrics/purge",
      { method: "POST" },
      { json: { ...body, dry_run: true }, schema: objectSchema },
    );
    if (probe.type !== "ok") {
      reportReadFailure(ctx, probe, t("admin:metrics.purge.unavailable"));
      return false;
    }
    const info = probe.value;
    const accounts = asObject(info["counted"]);
    const total = Object.values(accounts).reduce<number>((a, n) => a + (Number(n) || 0), 0);
    if (!total) {
      showToast(t("admin:metrics.purge.nothing"));
      return false;
    }
    const detail = Object.entries(accounts)
      .filter(([, n]) => Number(n) > 0)
      .map(([k, n]) => `${String(n)} ${PURGE_LABELS[k] ? t(PURGE_LABELS[k]) : k}`)
      .join(" · ");
    const message = t("admin:metrics.purge.message", { detail }) + (warning ? " " + warning : "");
    const ok =
      typedWord && ctx.openTypedConfirm
        ? await ctx.openTypedConfirm(title, message, typedWord, t("common:actions.delete"))
        : await openConfirm(title, message, true, t("common:actions.delete"));
    if (!ok) return false;
    const res = await http.request(
      "/api/admin/metrics/purge",
      { method: "POST" },
      { json: { ...body, dry_run: false }, schema: objectSchema },
    );
    if (res.type !== "ok") {
      reportFailure(ctx, res, t("admin:metrics.purge.failed"), {
        ambigu: t("admin:metrics.purge.unconfirmed"),
      });
      return false;
    }
    const done = asObject(res.value["deleted"]);
    const n = Object.values(done).reduce<number>((a, v) => a + (Number(v) || 0), 0);
    showToast(t("admin:metrics.purge.done", { count: n, n: formatNumber(n) }), "success");
    await loadAdminStats();
    return true;
  }
  async function resetWidget(widget: WidgetMetrique | null | undefined): Promise<void> {
    const spec = widget?.purge;
    if (!widget || !spec || !spec.target) return;
    await purge(
      { targets: [spec.target], event_types: spec.event_types || undefined },
      t("admin:metrics.reset_widget", { name: widget.title }),
      spec.destructive ? t("admin:metrics.purge.destructive_scope") : "",
    );
  }
  async function resetAllMetrics(): Promise<void> {
    await purge(
      { targets: ["usage_events", "metric_events", "tool_call_metrics"] },
      t("admin:metrics.purge.reset_all"),
      t("admin:metrics.purge.runs_kept"),
      t("admin:metrics.purge.word"),
    );
  }
  /** Export of the scope before purge, offered next to each action. */
  function exportUsage(days?: number): void {
    void links.downloadWithModal(
      "/api/admin/export-metrics?target=usage_events&days=" + (days || 30),
      t("admin:metrics.export_usage_title"),
      "usage_events.csv",
    );
  }

  // ── Loading and rendering ──────────────────────────────────────────────────
  const dataUrl = (ids: readonly string[]): string =>
    `/api/admin/stats-dynamic?scope_hours=${dashboardScope.value || 24}&ids=${encodeURIComponent(ids.join(","))}`;
  const mergeData = (json: Record<string, unknown>): void => {
    const received = isObject(json["data"]) ? (json["data"] as Record<string, WidgetData>) : {};
    dashboardData.value = { ...dashboardData.value, data: { ...dashboardData.value.data, ...received } };
  };

  let reportedCharts = false;
  /** Chart library missing: logged and shown only once per page opening. */
  function reportCharts(err: unknown): void {
    if (reportedCharts) return;
    reportedCharts = true;
    log.warn("[admin-metriques] chart library failed to load", err);
    showToast(t("admin:metrics.charts_unavailable"), "error");
  }

  /** Layout requested once, then only the visible widgets (Chart.js loaded in parallel); live charts then follow their own rate. */
  async function loadAdminStats(): Promise<void> {
    const maSequence = ++sequenceStats;
    ensureVendor("chart").catch(reportCharts);
    const failure = (r: ApiResult<unknown>): void => {
      updateFailure.value = true;
      loadFailed(
        "loadAdminStats",
        r.type === "network" ? t("admin:common.network_error") : t("admin:common.server_no_answer"),
        loadAdminStats,
      );
    };
    dashboardLoading.value = true;
    // Period chosen meanwhile on another Monitoring page.
    const commune = readPeriod();
    if (commune !== dashboardScope.value) {
      dashboardScope.value = commune;
      scopeLoading.value = true;
    }
    try {
      if (!dashboardData.value.layout.length) {
        const res = await http.request("/api/admin/stats-dynamic?layout=1", {}, { schema: objectSchema });
        if (maSequence !== sequenceStats) return;
        if (res.type !== "ok") return failure(res);
        const json = res.value;
        dashboardData.value = { layout: asObjectArray(json["layout"]) as WidgetMetrique[], data: {} };
        mergeData(json);
      }
      const first = lastUpdate.value === null;
      const ids = dashboardData.value.layout
        .map((w) => w.id)
        .filter((id) => isWidgetVisible(id) && (first || !liveTimer || !WIDGETS_LIVE.includes(id)));
      if (ids.length) {
        const res = await http.request(dataUrl(ids), {}, { schema: objectSchema });
        if (maSequence !== sequenceStats) return;
        if (res.type !== "ok") return failure(res);
        const json = res.value;
        mergeData(json);
      }
      loadSucceeded("loadAdminStats");
      updateFailure.value = false;
      lastUpdate.value = Date.now();
      void ctx.nextTick().then(renderDynamicDashboard);
    } finally {
      if (maSequence === sequenceStats) {
        dashboardLoading.value = false;
        scopeLoading.value = false;
      }
    }
  }

  /** Widget data just displayed, without waiting for the next poll. */
  async function loadWidgets(ids: readonly string[]): Promise<void> {
    const scope = dashboardScope.value;
    const res = await http.request(dataUrl(ids), {}, { schema: objectSchema });
    // Period changed while waiting: this response is stale.
    if (res.type === "ok" && scope === dashboardScope.value) mergeData(res.value);
    void ctx.nextTick().then(renderDynamicDashboard);
  }

  /** Automatic refresh paused or resumed (remembered); the Refresh button always stays available. */
  function toggleRefreshAuto(): void {
    refreshAuto.value = !refreshAuto.value;
    writeStorage(AUTO_KEY, refreshAuto.value ? "1" : "0");
    if (!wantedPolling) return;
    if (refreshAuto.value) {
      startDashboardPolling();
      void loadAdminStats();
    } else {
      if (pollingTimer) {
        clearInterval(pollingTimer);
        pollingTimer = null;
      }
      stopLivePolling();
    }
  }

  /** Processes the next chart of the queue, then moves on to the next frame while some remain. */
  function processNext(): void {
    image = 0;
    const [id, travail] = jobs.entries().next().value ?? [];
    if (!id || !travail) return;
    jobs.delete(id);
    travail();
    if (jobs.size) image = requestAnimationFrame(processNext);
  }

  function schedule(id: string, travail: () => void): void {
    jobs.set(id, travail);
    image ||= requestAnimationFrame(processNext);
  }

  /** Chart.js is requested on the fly (once); without it, rendering is postponed. */
  function renderDynamicDashboard(): void {
    const Builder = window.Chart;
    if (!Builder) {
      ensureVendor("chart").then(renderDynamicDashboard, reportCharts);
      return;
    }
    for (const id of Object.keys(instances)) {
      const canvas = document.getElementById(`chart_${id}`);
      if (!dashboardData.value.layout.find((l) => l.id === id) || !canvas || !isWidgetVisible(id))
        destroy(id);
    }
    for (const widget of dashboardData.value.layout) {
      if (!isWidgetVisible(widget.id)) continue;
      const data = dashboardData.value.data[widget.id];
      if (widget.type === "value" || widget.type === "table") continue;
      if (!data || data.error) continue;
      const canvas = document.getElementById(`chart_${widget.id}`);
      if (!(canvas instanceof HTMLCanvasElement)) continue;
      const existing = instances[widget.id];
      if (existing && existing.canvas === canvas) {
        if ((existing.data as unknown) === data) continue;
        const signature = JSON.stringify(data);
        if (signatures.get(existing) === signature) continue;
        signatures.set(existing, signature);
        schedule(widget.id, () => {
          if (instances[widget.id] !== existing) return;
          existing.data = data as unknown as typeof existing.data;
          existing.update("none");
        });
      } else {
        destroy(widget.id);
        schedule(widget.id, () => {
          if (!canvas.isConnected || instances[widget.id]) return;
          const graph = newGraph(canvas, widget, data);
          if (!graph) return;
          signatures.set(graph, JSON.stringify(data));
          instances[widget.id] = graph;
        });
      }
    }
  }

  async function refreshLiveWidgets(): Promise<void> {
    const visibles = WIDGETS_LIVE.filter(isWidgetVisible);
    if (!visibles.length) return;
    const res = await http.request(
      "/api/admin/stats-dynamic?ids=" + encodeURIComponent(visibles.join(",")),
      {},
      { schema: objectSchema },
    );
    if (res.type !== "ok") return;
    const data = asObject(res.value["data"]);
    const unseen = visibles.filter((id) => isObject(data[id]) && !asObject(data[id])["error"]);
    if (!unseen.length) return;
    mergeData({ data: Object.fromEntries(unseen.map((id) => [id, data[id]])) });
    void ctx.nextTick().then(renderDynamicDashboard);
  }
  function startLivePolling(): void {
    if (liveTimer || document.hidden) return;
    liveTimer = setInterval(() => void refreshLiveWidgets(), livePollMs.value);
  }
  function stopLivePolling(): void {
    if (liveTimer) {
      clearInterval(liveTimer);
      liveTimer = null;
    }
  }
  function startDashboardPolling(): void {
    wantedPolling = true;
    if (!refreshAuto.value) return;
    armPolling();
    startLivePolling();
  }
  function armPolling(): void {
    if (pollingTimer || document.hidden) return;
    pollingTimer = setInterval(() => {
      if (!dashboardLoading.value) void loadAdminStats();
    }, dashboardPollMs.value);
  }
  function stopDashboardPolling(): void {
    wantedPolling = false;
    if (pollingTimer) {
      clearInterval(pollingTimer);
      pollingTimer = null;
    }
    stopLivePolling();
    destroyAllCharts();
  }
  /** Destroys every live Chart.js instance: their global resize listener would outlive the removed canvas. */
  function destroyAllCharts(): void {
    jobs.clear();
    if (image) cancelAnimationFrame(image);
    image = 0;
    for (const id of Object.keys(instances)) destroy(id);
  }
  function destroy(id: string): void {
    try {
      instances[id]?.destroy();
    } catch (err) {
      log.debug("[admin-metriques] chart already destroyed", err);
    }
    delete instances[id];
  }

  /** Background tab: polling is suspended, the intention is kept. */
  function onVisibilityChange(): void {
    if (document.hidden) {
      if (pollingTimer) {
        clearInterval(pollingTimer);
        pollingTimer = null;
      }
      stopLivePolling();
    } else if (wantedPolling) {
      startDashboardPolling();
    }
  }
  document.addEventListener("visibilitychange", onVisibilityChange);
  const release = (): void => {
    destroyAllCharts();
    document.removeEventListener("visibilitychange", onVisibilityChange);
    wantedPolling = false;
  };

  return {
    dashboardData,
    dashboardLoading,
    lastUpdate,
    updateFailure,
    scopeLoading,
    refreshAuto,
    toggleRefreshAuto,
    dashboardScope,
    setDashboardScope,
    widgetPrefs,
    isWidgetVisible,
    toggleWidgetVisibility,
    allWidgetsList,
    resetWidgetPrefs,
    resetWidget,
    resetAllMetrics,
    exportUsage,
    kpiCategories: KPI_CATEGORIES,
    kpisInCategory,
    chartsInCategory,
    kpiGroups,
    chartGroups,
    kpiState,
    chartSummary,
    loadAdminStats,
    renderDynamicDashboard,
    startDashboardPolling,
    stopDashboardPolling,
    destroyAllCharts,
    dashboardPollMs,
    pollLabel,
    pollFaster,
    pollSlower,
    livePollMs,
    livePollLabel,
    liveFaster,
    liveSlower,
    adminAutoOpen,
    toggleAdminAutoOpen,
    release,
  };
}
