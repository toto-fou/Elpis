// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/navigation.ts — console navigation: current page and its address, families visible by role, leave guard and title focus. */
import type { Ref } from "vue";

import { blockRead } from "./state";
import type { BaseAdmin } from "./state";
import type { PageAdmin } from "./registry";
import { loadingOf, stillAwaited } from "./load-tracking";
import { readLocal, writeLocal } from "../../platform/browser-storage";
import { t } from "../../platform/i18n";
import { safely, safelyOrWarn } from "../../platform/log";

const DEFAULT_PAGE = "overview";
const AUTO_OPEN_KEY = "elpis_admin_auto_open";

export function createNavigation(b: BaseAdmin) {
  const { vue, ctx, e, nav, links } = b;
  const { computed, ref, watch } = vue;
  const { adminTab } = e;

  const refused = (id: string): boolean => nav.pages[id]?.role === "admin" && !b.isAdmin();
  const warnRefused = (): void => ctx.showToast(t("admin:nav.admin_only"));
  /** Page of the address bar, or `null`. */
  const addressed = (): string | null => nav.resolveLink(location.hash);
  /** Writes the page in the address: a new history entry when it designated another one, unless `inPlace`. */
  function writeAddress(page: string, inPlace = addressed() === page): void {
    if (location.hash === "#" + page) return;
    safely("[admin-navigation] history unavailable", () => {
      if (inPlace) history.replaceState(null, "", "#" + page);
      else history.pushState(null, "", "#" + page);
    });
  }

  // Deep link: admin.html#<page>, or an old address. Before the account is known it is only read.
  safelyOrWarn("[admin-navigation] unreadable address, landing page used", () => {
    adminTab.value = addressed() ?? DEFAULT_PAGE;
  });

  const adminIsAdmin = computed(() => b.isAdmin());
  const adminCanOpen = (id: string | undefined): boolean => {
    const page = nav.resolveLink(id);
    return page !== null && !refused(page);
  };
  /** Families and pages the role can open. */
  const adminNav = computed(() =>
    nav.families
      .map((f) => ({ ...f, pages: f.pages.filter((p) => !refused(p.id)) }))
      .filter((f) => f.pages.length > 0),
  );
  const adminPage = computed<PageAdmin>(() => nav.pages[adminTab.value] ?? nav.pages[DEFAULT_PAGE]!);
  const pageLoaders = computed(() => adminPage.value.loaders.map((l) => l[0]));
  /** What the page shows has been read once: re-read, it stays on screen. */
  const pageReady = computed(
    () => adminPage.value.stores.every((id) => blockRead(e, id)) && !stillAwaited(pageLoaders.value),
  );
  const pageLoading = computed(() => loadingOf(pageLoaders.value));
  const retryLoading = (): void => {
    for (const failure of pageLoading.value.failures) void failure.retry();
  };

  const adminH1: Ref<HTMLElement | null> = ref(null);
  const adminScroller: Ref<HTMLElement | null> = ref(null);

  async function goAdminPage(id: string): Promise<boolean> {
    const page = nav.resolveLink(id);
    if (page === null || refused(page)) return false;
    if (page === adminTab.value) return true;
    if (!(await links.adminConfirmLeave())) return false;
    adminTab.value = page;
    return true;
  }

  // The account is known, or changes: a page it cannot open gives way to the landing page.
  watch(
    () => b.refs.user.value?.role,
    (role) => {
      if (!role) return;
      if (refused(adminTab.value)) {
        warnRefused();
        adminTab.value = DEFAULT_PAGE;
      }
      if (location.hash) writeAddress(adminTab.value, true);
    },
    { immediate: true },
  );
  watch(adminTab, (page) => {
    e.adminChangesOpen.value = false;
    if (b.refs.user.value) writeAddress(page);
    void ctx.nextTick().then(() => {
      if (adminScroller.value) adminScroller.value.scrollTop = 0;
    });
  });

  /** Browser Back / Forward: the console follows the address, unless the page is modified (asks before). */
  async function onPopState(): Promise<void> {
    const page = addressed() ?? DEFAULT_PAGE;
    if (page === adminTab.value) return;
    if (refused(page)) {
      warnRefused();
      return writeAddress(adminTab.value);
    }
    if (links.adminDirtyCount()) {
      writeAddress(adminTab.value);
      if (!(await links.adminConfirmLeave())) return;
    }
    adminTab.value = page;
  }

  function focusAdminTitle(): void {
    void ctx.nextTick().then(() => {
      adminH1.value?.focus({ preventScroll: true });
    });
  }

  const surPopState = (): void => {
    void onPopState();
  };
  window.addEventListener("popstate", surPopState);
  const release = (): void => window.removeEventListener("popstate", surPopState);

  // ── Page that opens at sign-in ──────────────────────────────────────────────
  const adminAutoOpen = ref(!["0", "false"].includes(readLocal(AUTO_OPEN_KEY) ?? ""));
  function toggleAdminAutoOpen(): void {
    const on = (adminAutoOpen.value = !adminAutoOpen.value);
    writeLocal(AUTO_OPEN_KEY, on ? "1" : "0");
    ctx.showToast(on ? t("admin:shell.opens_console") : t("admin:shell.opens_chat"));
  }

  return {
    adminIsAdmin,
    adminCanOpen,
    adminNav,
    adminPage,
    pageReady,
    pageLoading,
    retryLoading,
    adminH1,
    adminScroller,
    goAdminPage,
    focusAdminTitle,
    adminAutoOpen,
    toggleAdminAutoOpen,
    release,
  };
}

export type SurfaceNavigation = ReturnType<typeof createNavigation>;
