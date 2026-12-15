// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/overview.ts — overview of the console ("To handle", services, last 24 h) and "Restart needed" state. */
import { schemaReponseEtatRedemarrage, schemaReponseVueEnsemble } from "@elpis/contracts";
import type { ReponseVueEnsemble } from "@elpis/contracts";
import type { Ref } from "vue";

import { formatNumber, formatRelative } from "../../platform/format";
import { failureMessage } from "../../platform/http/result";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import type { BaseAdmin } from "./state";

const viewSchema = schemaReponseVueEnsemble.partial().required({ alerts: true, services: true });

type ActionPreview = { action: string; page?: string };

const SERVICE_STATES: Readonly<Record<string, readonly [TextKey, string]>> = Object.freeze({
  ok: ["admin:overview.state.ok", "ph-check-circle"],
  down: ["admin:overview.state.down", "ph-x-circle"],
  warn: ["admin:overview.state.warn", "ph-warning"],
  off: ["admin:overview.state.off", "ph-minus-circle"],
  unknown: ["admin:overview.state.unknown", "ph-question"],
});
const UNKNOWN_STATE: readonly [TextKey, string] = ["admin:overview.state.unknown", "ph-question"];

function tempsRelatif(ts: number | null | undefined): string {
  if (!ts) return t("admin:overview.never");
  const s = Math.max(0, Date.now() / 1000 - ts);
  const short = { style: "short" } as const;
  if (s < 3600) return formatRelative(-Math.max(1, Math.round(s / 60)), "minute", short);
  if (s < 86400) return formatRelative(-Math.round(s / 3600), "hour", short);
  return formatRelative(-Math.round(s / 86400), "day", short);
}

export function formatCompact(n: unknown): string {
  const v = Number(n) || 0;
  if (v >= 1e6) return formatNumber(Math.round(v / 1e5) / 10) + " M";
  if (v >= 1e4) return formatNumber(Math.round(v / 1e3)) + " k";
  return formatNumber(v);
}

export function createOverview(b: BaseAdmin) {
  const { vue, ctx, e, nav, links, http } = b;
  const { computed, ref } = vue;
  const overview: Ref<ReponseVueEnsemble | null> = ref(null);
  const overviewLoading = ref(false);
  const overviewFailed = ref(false);
  const overviewNow = ref(Date.now());
  let timer: ReturnType<typeof setInterval> | null = null;

  /** One server round (15 s cache on the server); a partial body is completed so as not to break the rendering. */
  async function loadOverview(refresh?: unknown): Promise<void> {
    overviewLoading.value = true;
    try {
      const r = await http.request(
        "/api/admin/overview" + (refresh === true ? "?refresh=1" : ""),
        {},
        { schema: viewSchema },
      );
      if (r.type === "ok") {
        const d = r.value;
        overview.value = {
          generated_at: d.generated_at ?? 0,
          alerts: d.alerts,
          services: d.services,
          kpis: { users: 0, turns: 0, tokens: 0, failures: 0, tool_calls: 0, tool_failures: 0, ...d.kpis },
          backup: d.backup ?? { at: null, remote_enabled: false },
          setup: Array.isArray(d.setup) ? d.setup : [],
          restart: d.restart ?? { pending: [] },
          role: d.role ?? "admin",
        };
        overviewFailed.value = false;
        e.restartPending.value = overview.value.restart.pending;
      } else overviewFailed.value = true;
    } finally {
      overviewLoading.value = false;
      overviewNow.value = Date.now();
    }
  }
  function stopOverviewPolling(): void {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }
  function startOverviewPolling(): void {
    stopOverviewPolling();
    timer = setInterval(() => {
      overviewNow.value = Date.now();
      if (document.hidden || overviewLoading.value) return;
      const at = overview.value?.generated_at;
      if (!at || Date.now() / 1000 - at >= 30) void loadOverview();
    }, 5000);
  }

  const overviewAge = computed(() => {
    const at = overview.value?.generated_at;
    if (!at) return "";
    const s = Math.max(0, Math.round(overviewNow.value / 1000 - at));
    if (s < 5) return t("admin:overview.just_now");
    if (s < 60) return formatRelative(-s, "second", { style: "short" });
    return formatRelative(-Math.round(s / 60), "minute", { style: "short" });
  });
  const overviewAttention = computed(() => (overview.value?.alerts ?? []).length);
  const overviewSetupLeft = computed(() => (overview.value?.setup ?? []).filter((x) => !x.done).length);
  const overviewStateLabel = (st: string): string => t((SERVICE_STATES[st] ?? UNKNOWN_STATE)[0]);
  const overviewStateIcon = (st: string): string => (SERVICE_STATES[st] ?? UNKNOWN_STATE)[1];

  /** Pages concerned by config.json paths ("Inference, Maintenance"). */
  function overviewPagesFor(paths: readonly string[] | undefined): string {
    const output: string[] = [];
    let other = false;
    for (const p of paths ?? []) {
      const id = nav.pageForPath(p);
      const label = id && nav.pages[id] ? nav.pages[id].label : "";
      if (label) {
        if (!output.includes(label)) output.push(label);
      } else other = true;
    }
    if (other) output.push(t("admin:overview.other_settings"));
    return output.join(", ");
  }
  function overviewAlertDetail(a: { id: string; detail?: string; paths?: readonly string[] }): string {
    if (a.id === "restart") return overviewPagesFor(a.paths);
    return a.detail || "";
  }
  const overviewBackupLabel = (): string => tempsRelatif(overview.value?.backup.at);

  async function runOverviewAction(a: ActionPreview | null | undefined): Promise<void> {
    if (!a || !a.action) return;
    if (a.action === "restart") {
      await links.restartServer();
      return;
    }
    if (a.action === "backup") {
      await links.downloadBackup("full");
      void loadOverview(true);
      return;
    }
    if (a.page) void links.goAdminPage(a.page);
  }

  /** Shortcuts: open the page then the right object. */
  async function overviewShortcut(kind: string): Promise<void> {
    if (kind === "account") {
      if (await links.goAdminPage("accounts")) {
        void ctx.nextTick().then(() => {
          if (ctx.showNewUserModal) ctx.showNewUserModal.value = true;
        });
      }
    } else if (kind === "engine") {
      if (await links.goAdminPage("inference")) {
        void ctx.nextTick().then(() => {
          e.engineSel.value = "__new__";
          links.onEngineSelect();
        });
      }
    } else if (kind === "logs") void links.goAdminPage("logs");
    else if (kind === "backup") {
      await links.downloadBackup("full");
      void loadOverview(true);
    }
  }

  // ── "Restart needed" ───────────────────────────────────────
  let obsoleteRestartReported = false;
  /** The "Restart needed" indicator may be stale: one alert per series of failures. */
  function reportRestartObsolete(): void {
    if (obsoleteRestartReported) return;
    obsoleteRestartReported = true;
    ctx.showToast(t("admin:overview.restart_status_failed"), "error");
  }
  async function loadRestartStatus(): Promise<void> {
    if (!b.isAdmin()) return;
    const r = await http.request("/api/admin/restart-status", {}, { schema: schemaReponseEtatRedemarrage });
    if (r.type === "ok") {
      e.restartPaths.value = new Set(r.value.paths);
      e.restartPending.value = r.value.pending;
      obsoleteRestartReported = false;
    } else if (failureMessage(r, "") !== null) reportRestartObsolete();
  }
  const adminChangeNeedsRestart = (c: { store: string; path: string } | null | undefined): boolean =>
    !!c && c.store === "config" && e.restartPaths.value.has(c.path);

  return {
    overview,
    overviewLoading,
    overviewFailed,
    loadOverview,
    startOverviewPolling,
    stopOverviewPolling,
    overviewAge,
    overviewAttention,
    overviewSetupLeft,
    overviewStateLabel,
    overviewStateIcon,
    overviewAlertDetail,
    overviewBackupLabel,
    formatCompact,
    runOverviewAction,
    overviewShortcut,
    restartPaths: e.restartPaths,
    restartPending: e.restartPending,
    loadRestartStatus,
    adminChangeNeedsRestart,
  };
}
