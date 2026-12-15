// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/navigation.ts — console navigation: current page and deep link, entries visible by role, leave guard, Account menu and title focus. */
import type { Ref } from "vue";

import type { BaseAdmin } from "./state";
import { loadersOf, type PageAdmin } from "./registry";
import { loadingOf } from "./load-tracking";
import { t } from "../../platform/i18n";
import { log } from "../../platform/log";

const DEFAULT_PAGE = "overview";

const unknownPage = (id: string): PageAdmin => ({
  id,
  labelKey: "admin:nav.unknown_page",
  get label() {
    return t("admin:nav.unknown_page");
  },
  entry: "",
  entryLabelKey: "admin:nav.unknown_page",
  get entryLabel() {
    return t("admin:nav.unknown_page");
  },
  wide: true,
  stores: [],
  loaders: [],
  tabs: [],
  paths: [],
  keywordsKey: null,
  role: "staff",
});

export function createNavigation(b: BaseAdmin) {
  const { vue, ctx, e, nav, links } = b;
  const { computed, ref, watch } = vue;
  const { adminTab, adminTabs: adminTabs } = e;
  const adminOnly = (): boolean => typeof window !== "undefined" && !!window.__ADMIN_ONLY_MODE__;

  const refusee = (id: string, tab = ""): boolean => nav.roleOf(id, tab) === "admin" && !b.isAdmin();
  /** Admin-only tab requested by a non-admin on a page they can open: they land on the first allowed tab. */
  const tabRefused = (id: string, tab = ""): boolean => !!tab && !refusee(id) && refusee(id, tab);
  const warnSecurity = (): void => ctx.showToast(t("admin:nav.security_log_admin_only"));
  const anchorOf = (page: string, tab: string): string => "#" + page + (tab ? "/" + tab : "");
  /** Replaces the address without a new history entry (dedicated console only). */
  const rewriteAnchor = (page: string, tab: string): void => {
    if (!adminOnly() || !nav.pages[page]?.tabs.length) return;
    try {
      if (location.hash !== anchorOf(page, tab)) history.replaceState(null, "", anchorOf(page, tab));
    } catch (err) {
      log.debug("[admin-navigation] history unavailable", err);
    }
  };
  // Deep link: admin.html#<page>[/<tab>] (or an old id, through the aliases); admin-only page refused to the others.
  try {
    const hash = typeof location !== "undefined" && location.hash ? location.hash.slice(1) : "";
    const deepLink = nav.resolveLink(hash);
    if (deepLink && !(b.refs.user.value && refusee(deepLink.page))) {
      adminTab.value = deepLink.page;
      if (deepLink.tab) adminTabs.value = { [deepLink.page]: deepLink.tab };
      if (b.refs.user.value && tabRefused(deepLink.page, deepLink.tab)) {
        adminTabs.value = {};
        warnSecurity();
      }
      // Unknown account: the anchor stays intact, the account rewrites it without a new history entry.
      if (b.refs.user.value) rewriteAnchor(deepLink.page, activeTab(deepLink.page));
    }
  } catch (err) {
    log.warn("[admin-navigation] unreadable address, landing page used", err);
  }

  /** Tabs the role can open; a bar only makes sense from two. */
  function openableTabs(page: string): readonly { id: string; label: string }[] {
    return (nav.pages[page]?.tabs ?? [])
      .filter((o) => o.role !== "admin" || b.isAdmin())
      .map((o) => ({ id: o.id, label: t(o.labelKey) }));
  }
  /** Tab shown of a tabbed page ("" otherwise): the choice, or the first one the role can open. */
  function activeTab(page: string): string {
    const allowed = openableTabs(page);
    return (allowed.find((o) => o.id === adminTabs.value[page]) ?? allowed[0])?.id ?? "";
  }
  const adminCurrentTab = computed(() => activeTab(adminTab.value));

  const adminIsAdmin = computed(() => b.isAdmin());
  const adminCanOpen = (id: string | undefined, tab?: string): boolean => {
    const dest = nav.resolveLink(id);
    return !!dest && !refusee(dest.page, tab || dest.tab);
  };
  const adminNav = computed(() => nav.entries.filter((entry) => entry.role === "staff" || b.isAdmin()));
  const adminPage = computed<PageAdmin>(
    () => nav.pages[adminTab.value] ?? nav.pages[DEFAULT_PAGE] ?? unknownPage(adminTab.value),
  );
  const pageLoading = computed(() =>
    loadingOf(loadersOf(adminPage.value, adminCurrentTab.value).map((l) => l[0])),
  );
  const retryLoading = (): void => {
    for (const failure of pageLoading.value.failures) void failure.retry();
  };
  const adminTabTitle = computed(() => t(adminPage.value.labelKey));

  const lastPagePerEntry: Record<string, string> = {};
  const adminH1: Ref<HTMLElement | null> = ref(null);
  const adminScroller: Ref<HTMLElement | null> = ref(null);

  async function goAdminPage(id: string, tab?: string): Promise<boolean> {
    const dest = nav.resolveLink(id);
    if (!dest) return false;
    const target = dest.page;
    if (refusee(target)) return false;
    let chosen = tab && nav.pages[target]?.tabs.some((o) => o.id === tab) ? tab : dest.tab;
    if (tabRefused(target, chosen)) {
      warnSecurity();
      chosen = "";
    }
    if (!chosen && tabRefused(target, adminTabs.value[target])) {
      adminTabs.value = { ...adminTabs.value, [target]: "" };
    }
    if (target === adminTab.value && (!chosen || chosen === activeTab(target))) return true;
    if (target !== adminTab.value && !(await links.adminConfirmLeave())) return false;
    if (chosen) adminTabs.value = { ...adminTabs.value, [target]: chosen };
    adminTab.value = target;
    return true;
  }
  /** Changes tab in the shown page (a tabbed page declares no `stores`: nothing to confirm). */
  const goAdminTab = (page: string, tab: string): Promise<boolean> => goAdminPage(page, tab);
  /** Clicking an entry brings back to its last opened sub-page rather than the top of the list. */
  function goAdminEntry(entry: { id: string; pages: readonly { id: string }[] } | null | undefined): void {
    if (!entry || !entry.pages || !entry.pages.length) return;
    const last = lastPagePerEntry[entry.id];
    const first = entry.pages[0];
    void goAdminPage(last && entry.pages.some((p) => p.id === last) ? last : (first?.id ?? ""));
  }

  // Account known after reading the anchor: admin page refused = landing page; admin tab refused = first allowed tab, with a warning.
  watch(
    () => [adminTab.value, adminTabs.value[adminTab.value], b.refs.user.value] as const,
    ([tab, tabId, u]) => {
      if (!u) return;
      if (refusee(tab)) {
        adminTabs.value = {};
        adminTab.value = DEFAULT_PAGE;
      } else if (tabRefused(tab, tabId)) {
        adminTabs.value = { ...adminTabs.value, [tab]: "" };
        warnSecurity();
        rewriteAnchor(tab, activeTab(tab));
      }
    },
    { immediate: true },
  );
  // Another account in the same browser does not inherit the remembered tabs; the same account signed in again keeps them.
  let lastAccount = b.refs.user.value?.username ?? null;
  watch(
    () => b.refs.user.value?.username ?? null,
    (next) => {
      if (next === null) return;
      if (lastAccount !== null && next !== lastAccount) adminTabs.value = {};
      lastAccount = next;
      rewriteAnchor(adminTab.value, activeTab(adminTab.value));
    },
  );

  watch(
    () => [adminTab.value, adminCurrentTab.value] as const,
    ([tab, tabId], previous) => {
      const page = nav.pages[tab];
      if (page) lastPagePerEntry[page.entry] = tab;
      e.adminMeOpen.value = false;
      e.adminChangesOpen.value = false;
      // The address is written only in the dedicated console: the embedded view shares its URL with the chat.
      if (adminOnly() && page && b.refs.user.value) {
        try {
          const current = nav.resolveLink(location.hash.slice(1));
          const sameLink = current?.page === tab && (!tabId || current.tab === tabId);
          if (!sameLink) history.pushState(null, "", "#" + tab + (tabId ? "/" + tabId : ""));
        } catch (err) {
          log.debug("[admin-navigation] history unavailable", err);
        }
      }
      if (previous && previous[0] === tab) return;
      void ctx.nextTick().then(() => {
        if (adminScroller.value) adminScroller.value.scrollTop = 0;
      });
    },
  );

  /** Browser Back / Forward: the console follows the anchor (page and tab), unless the page is modified (asks before). */
  async function onPopState(): Promise<void> {
    if (!adminOnly()) return;
    const dest = nav.resolveLink(location.hash.slice(1));
    if (!dest || refusee(dest.page)) return;
    let tabId = dest.tab;
    if (tabRefused(dest.page, tabId)) {
      warnSecurity();
      tabId = "";
    }
    const otherPage = dest.page !== adminTab.value;
    // A bare anchor is the first tab the role can open.
    const wanted = tabId || firstOpenable(dest.page);
    if (!otherPage && (!wanted || wanted === adminCurrentTab.value)) {
      rewriteAnchor(dest.page, wanted);
      return;
    }
    if (otherPage && links.adminDirtyCount()) {
      try {
        history.pushState(null, "", "#" + adminTab.value);
      } catch (err) {
        log.debug("[admin-navigation] history unavailable", err);
      }
      if (!(await links.adminConfirmLeave())) return;
    }
    rewriteAnchor(dest.page, wanted);
    if (wanted) adminTabs.value = { ...adminTabs.value, [dest.page]: wanted };
    adminTab.value = dest.page;
  }
  const firstOpenable = (page: string): string => openableTabs(page)[0]?.id ?? "";

  /** Closing of the Account menu and of the metrics menu on outside click, on the path frozen at the start of the event. */
  function onDocumentClick(ev: MouseEvent): void {
    const path = ev.composedPath ? ev.composedPath() : [ev.target];
    const inside = (sel: string): boolean => path.some((n) => n instanceof Element && n.matches(sel));
    if (e.adminMeOpen.value && !inside("[data-adm-me]")) e.adminMeOpen.value = false;
    if (e.dashMenu.value && !inside("[data-dash-menu]")) e.dashMenu.value = null;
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
  document.addEventListener("click", onDocumentClick);
  const release = (): void => {
    window.removeEventListener("popstate", surPopState);
    document.removeEventListener("click", onDocumentClick);
  };

  return {
    adminIsAdmin,
    adminCanOpen,
    adminNav,
    adminPage,
    adminTabTitle,
    pageLoading,
    retryLoading,
    adminH1,
    adminScroller,
    goAdminPage,
    goAdminTab,
    activeTab,
    openableTabs,
    adminCurrentTab,
    goAdminEntry,
    focusAdminTitle,
    release,
  };
}

export type SurfaceNavigation = ReturnType<typeof createNavigation>;
