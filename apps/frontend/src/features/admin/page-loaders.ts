// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/page-loaders.ts — loaders of the displayed page and tab: a single watcher, a single pass per change. */
import { watch } from "vue";
import type { Ref } from "vue";

import { loadersOf, NAV_ADMIN } from "./registry";

/** What the loading reads and drives on the console surface. */
interface LoadingSurface {
  adminTab: Ref<string>;
  adminCurrentTab: Readonly<Ref<string>>;
  startDashboardPolling(): void;
  stopDashboardPolling(): void;
  startOverviewPolling(): void;
  stopOverviewPolling(): void;
  followLog(yes: boolean): void;
  loadRestartStatus(): Promise<unknown>;
}

/** Starts the loaders of the page and of the tab (first source carrying each); polling and live log only where they are shown. */
function loadAdminPage(
  a: LoadingSurface,
  sources: readonly (object | null)[],
  page: string,
  tab: string,
): void {
  if (page === "dashboard") a.startDashboardPolling();
  else a.stopDashboardPolling();
  if (page === "overview") a.startOverviewPolling();
  else a.stopOverviewPolling();
  a.followLog(page === "logs" && tab === "technical");
  for (const [name, ...args] of loadersOf(NAV_ADMIN.pages[page], tab)) {
    for (const src of sources) {
      const f = src ? (src as Record<string, unknown>)[name] : undefined;
      if (typeof f === "function") {
        void (f as (...a: unknown[]) => unknown)(...args);
        break;
      }
    }
  }
}

/** A single watcher on the open console, page and tab: each change, even simultaneous, starts the loaders only once. */
export function trackConsoleLoading(
  isAdminView: Ref<boolean>,
  admin: () => LoadingSurface | null,
  sources: () => readonly (object | null)[],
): void {
  watch(
    () => [isAdminView.value, admin()?.adminTab.value, admin()?.adminCurrentTab.value] as const,
    ([actif, page, tab], previous) => {
      const a = admin();
      if (!a) return;
      if (!actif) {
        a.stopDashboardPolling();
        a.stopOverviewPolling();
        a.followLog(false);
        return;
      }
      if (!page) return;
      loadAdminPage(a, sources(), page, tab ?? "");
      if (!previous?.[0]) void a.loadRestartStatus();
    },
  );
}
