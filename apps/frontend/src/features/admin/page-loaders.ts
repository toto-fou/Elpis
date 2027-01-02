// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/page-loaders.ts — loaders of the page on screen: a single watcher, a single pass per change. */
import { watch } from "vue";
import type { Ref } from "vue";

import { NAV_ADMIN } from "./registry";

/** What the loading reads and drives on the console surface. */
interface LoadingSurface {
  adminTab: Ref<string>;
  followActivity(page: string | null): void;
  followOverview(page: string | null): void;
  followLog(yes: boolean): void;
  loadRestartStatus(): Promise<unknown>;
}

/** Starts the loaders of the page (first source carrying each); figures and live log are followed only where they are shown. */
function loadAdminPage(a: LoadingSurface, sources: readonly (object | null)[], page: string): void {
  a.followActivity(page);
  a.followOverview(page);
  a.followLog(page === "technical-log");
  for (const [name, ...args] of NAV_ADMIN.pages[page]?.loaders ?? []) {
    for (const src of sources) {
      const f = src ? (src as Record<string, unknown>)[name] : undefined;
      if (typeof f === "function") {
        void (f as (...a: unknown[]) => unknown)(...args);
        break;
      }
    }
  }
}

/** A single watcher on the open console and its page: each change, even simultaneous, starts the loaders only once. */
export function trackConsoleLoading(
  isAdminView: Ref<boolean>,
  admin: () => LoadingSurface | null,
  sources: () => readonly (object | null)[],
): void {
  watch(
    () => [isAdminView.value, admin()?.adminTab.value] as const,
    ([open, page], previous) => {
      const a = admin();
      if (!a) return;
      if (!open) {
        a.followActivity(null);
        a.followOverview(null);
        a.followLog(false);
        return;
      }
      if (!page) return;
      loadAdminPage(a, sources(), page);
      if (!previous?.[0]) void a.loadRestartStatus();
    },
  );
}
