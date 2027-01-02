// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/overview.ts — home page of the console: how the services are doing, what needs an administrator, the first steps of a new instance, what waits for a restart. */
import { overviewSchema, restartStatusSchema } from "@elpis/contracts";
import type { Overview } from "@elpis/contracts";
import { computed, ref, shallowRef } from "vue";

import { readLocal, writeLocal } from "../../platform/browser-storage";
import { failureMessage } from "../../platform/http/result";
import { t } from "../../platform/i18n";
import { whileBusy } from "./failure";
import { trackLoading } from "./load-tracking";
import { pageSignals } from "./page-state";
import type { BaseAdmin } from "./state";

const LATER_KEY = "elpis_setup_later";
const STEPS = ["engine", "https", "passwords", "accounts", "backup"] as const;
export type SetupStep = (typeof STEPS)[number];
/** Pages whose settings the first steps show. */
export const SETUP_PAGES: readonly string[] = ["inference", "password-policy", "backup"];

const TICK_MS = 5000;
/** Time between two readings: on the home page, then elsewhere, where only the panel shows them. */
const HOME_MS = 30_000;
const PANEL_MS = 120_000;

export function createOverview(b: BaseAdmin) {
  const { ctx, e, nav, links, http } = b;
  const overview = shallowRef<Overview | null>(null);
  const overviewLoading = ref(false);
  let timer: ReturnType<typeof setInterval> | undefined;
  /** Time of the last request: a failure waits for its turn like the rest. */
  let askedAt = 0;

  /** Reads how everything is doing; `refresh`: tries it again now rather than within the last seconds. */
  async function loadOverview(refresh?: unknown): Promise<void> {
    askedAt = Date.now();
    await whileBusy(overviewLoading, () =>
      trackLoading(
        "loadOverview",
        async () => {
          const address = `/api/admin/overview${refresh === true ? "?refresh=1" : ""}`;
          const r = await http.get(address, overviewSchema);
          if (r.type !== "ok") return false;
          overview.value = r.value;
          e.restartPending.value = r.value.restart.pending;
          return true;
        },
        loadOverview,
      ),
    );
  }
  /** Follows the services for the page on screen; `null` stops. */
  function followOverview(page: string | null): void {
    clearInterval(timer);
    if (page === null) return;
    const every = page === "overview" ? HOME_MS : PANEL_MS;
    if (page !== "overview" && !askedAt) void loadOverview();
    timer = setInterval(() => {
      if (!document.hidden && !overviewLoading.value && Date.now() - askedAt >= every) void loadOverview();
    }, TICK_MS);
  }

  /** Pages of the settings that wait for a restart. */
  function pagesOf(paths: readonly string[]): string {
    const names = paths.map((path) => nav.pages[nav.pageForPath(path)]?.label);
    const known = new Set(names.filter((name) => name !== undefined));
    return [...known, ...(names.includes(undefined) ? [t("admin:overview.other_settings")] : [])].join(", ");
  }

  // ── First steps ─────────────────────────────────────────────────────────────
  const postponed = ref(new Set(readLocal(LATER_KEY)?.split(",")));
  /** The steps of a new instance while one of them waits for an answer, else `null`. */
  const setupSteps = computed(() => {
    const done = overview.value?.setup;
    if (!done || !b.isAdmin()) return null;
    const steps = STEPS.map((id) => {
      const later = postponed.value.has(id) ? ("later" as const) : ("todo" as const);
      return { id, state: done[id] ? ("done" as const) : later };
    });
    return steps.some(({ state }) => state === "todo") ? steps : null;
  });
  /** What is put off comes back among what is to handle. */
  function postponeStep(id: SetupStep): void {
    postponed.value = new Set([...postponed.value, id]);
    writeLocal(LATER_KEY, [...postponed.value].join());
  }

  // ── What starts on another page ─────────────────────────────────────────────
  async function openNewAccount(): Promise<void> {
    if (await links.goAdminPage("accounts")) links.startAccount();
  }
  async function openNewEngine(): Promise<void> {
    if (await links.goAdminPage("inference")) links.addEngine();
  }

  async function openNewServer(): Promise<void> {
    if (await links.goAdminPage("mcp")) links.addServer();
  }

  // ── Restart ─────────────────────────────────────────────────────────────────
  let staleReported = false;
  async function loadRestartStatus(): Promise<void> {
    if (!b.isAdmin()) return;
    const r = await http.get("/api/admin/restart-status", restartStatusSchema);
    if (r.type === "ok") {
      e.restartPaths.value = new Set(r.value.paths);
      e.restartPending.value = r.value.pending;
      staleReported = false;
    } else if (failureMessage(r, "") !== null && !staleReported) {
      // Said once per series of failures.
      staleReported = true;
      ctx.showToast(t("admin:overview.restart_status_failed"), "error");
    }
  }

  return {
    overview,
    overviewLoading,
    loadOverview,
    followOverview,
    /** The first steps already tell what is missing. */
    pageSignals: computed(() => pageSignals(setupSteps.value ? null : overview.value)),
    pagesOf,
    setupSteps,
    postponeStep,
    openNewAccount,
    openNewEngine,
    openNewServer,
    restartPaths: e.restartPaths,
    restartPending: e.restartPending,
    loadRestartStatus,
  };
}
