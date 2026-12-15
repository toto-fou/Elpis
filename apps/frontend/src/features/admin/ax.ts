// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/ax.ts — AX memory (sites visited by the assistant browser): list, ASCII tree, deletions and "stale" marking, single or grouped. */
import type { Ref } from "vue";

import { asObjectArray, asNumber, asObject, asString } from "../../utils/json-read";
import { objectSchema, reportFailure, reportReadFailure } from "./failure";
import type { BaseAdmin } from "./state";
import { t } from "../../platform/i18n";

interface SiteAx {
  site: string;
  [key: string]: unknown;
}

const ambiguous = () => ({ ambigu: t("admin:connections.ax.unconfirmed") });

export function createAx(b: BaseAdmin) {
  const { vue, ctx, http } = b;
  const { ref } = vue;
  const { showToast, openConfirm } = ctx;
  const confirmTyped = (title: string, message: string, word: string, label: string): Promise<boolean> =>
    ctx.openTypedConfirm
      ? ctx.openTypedConfirm(title, message, word, label)
      : openConfirm(title, message, true, label);
  const axSites: Ref<SiteAx[]> = ref([]);
  const axSelected: Ref<string[]> = ref([]);
  const axExpanded: Ref<Record<string, boolean>> = ref({});
  const axTrees: Ref<Record<string, string>> = ref({});
  const axTreeLoading: Ref<Record<string, boolean>> = ref({});
  const axLoading = ref(false);
  const showAxModal = ref(false);

  async function loadAxSites(): Promise<void> {
    axLoading.value = true;
    try {
      const r = await http.request("/api/ax/sites", {}, { schema: objectSchema });
      if (r.type !== "ok") {
        reportReadFailure(ctx, r, t("admin:connections.ax.unavailable"));
        return;
      }
      axSites.value = asObjectArray(r.value["sites"]) as SiteAx[];
      axSelected.value = [];
    } finally {
      axLoading.value = false;
    }
  }
  async function openAxModal(): Promise<void> {
    showAxModal.value = true;
    await loadAxSites();
  }

  async function toggleAxSite(site: string): Promise<void> {
    if (axExpanded.value[site]) {
      axExpanded.value = { ...axExpanded.value, [site]: false };
      return;
    }
    axExpanded.value = { ...axExpanded.value, [site]: true };
    if (!axTrees.value[site]) {
      axTreeLoading.value = { ...axTreeLoading.value, [site]: true };
      try {
        const r = await http.request(
          "/api/ax/sites/" + encodeURIComponent(site) + "/tree-ascii",
          {},
          { schema: objectSchema },
        );
        if (r.type === "ok")
          axTrees.value = {
            ...axTrees.value,
            [site]: asString(r.value["ascii"]) || t("admin:connections.ax.empty_tree"),
          };
        else reportFailure(ctx, r, t("admin:connections.ax.tree_unavailable", { site }));
      } finally {
        axTreeLoading.value = { ...axTreeLoading.value, [site]: false };
      }
    }
  }
  function toggleSelectAllAx(ev: Event): void {
    const checked = ev.target instanceof HTMLInputElement && ev.target.checked;
    axSelected.value = checked ? axSites.value.map((s) => s.site) : [];
  }

  async function deleteSite(site: string, withCredentials?: boolean): Promise<void> {
    const msg = withCredentials
      ? t("admin:connections.ax.delete_site_with_credentials", { site })
      : t("admin:connections.ax.delete_site", { site });
    const ok = await openConfirm(msg, "", false, t("common:actions.delete"));
    if (!ok) return;
    const url =
      "/api/ax/sites/" + encodeURIComponent(site) + (withCredentials ? "?include_credentials=true" : "");
    const r = await http.request(url, { method: "DELETE" }, { schema: objectSchema });
    if (r.type !== "ok") {
      reportFailure(ctx, r, t("admin:connections.ax.delete_failed"), ambiguous());
      return;
    }
    const d = asObject(r.value["deleted"]);
    const siteDeleted = t("admin:connections.ax.site_deleted", {
      nodes: asNumber(d["nodes"]),
      transitions: asNumber(d["transitions"]),
    });
    showToast(siteDeleted, "success");
    const trees = { ...axTrees.value };
    delete trees[site];
    axTrees.value = trees;
    const expandedCopy = { ...axExpanded.value };
    delete expandedCopy[site];
    axExpanded.value = expandedCopy;
    await loadAxSites();
  }
  async function deleteCreds(site: string): Promise<void> {
    const ok = await openConfirm(
      t("admin:connections.ax.delete_credentials_title", { site }),
      "",
      false,
      t("common:actions.delete"),
    );
    if (!ok) return;
    const r = await http.request("/api/ax/sites/" + encodeURIComponent(site) + "/credentials", {
      method: "DELETE",
    });
    if (r.type === "ok") {
      showToast(t("admin:connections.ax.credentials_deleted"), "success");
      await loadAxSites();
    } else reportFailure(ctx, r, t("admin:connections.ax.delete_failed"), ambiguous());
  }
  async function markStale(site: string): Promise<void> {
    const r = await http.request(
      "/api/ax/sites/" + encodeURIComponent(site) + "/mark-stale",
      { method: "POST" },
      { schema: objectSchema },
    );
    if (r.type !== "ok") {
      reportFailure(ctx, r, t("admin:connections.ax.mark_failed"), ambiguous());
      return;
    }
    const marked = t("admin:connections.ax.marked", { value: asNumber(r.value["marked"]), site });
    showToast(marked, "success");
    const trees = { ...axTrees.value };
    delete trees[site];
    axTrees.value = trees;
    if (axExpanded.value[site]) {
      await toggleAxSite(site);
      await toggleAxSite(site);
    }
  }
  async function bulkDelete(withCredentials?: boolean): Promise<void> {
    if (axSelected.value.length === 0) return;
    const msg =
      t("admin:connections.ax.bulk_delete_title", { value: axSelected.value.length }) +
      (withCredentials ? t("admin:connections.ax.bulk_delete_credentials") : "");
    const ok = await openConfirm(msg, "", false, t("common:actions.delete"));
    if (!ok) return;
    const r = await http.request(
      "/api/ax/bulk-delete",
      { method: "POST" },
      { json: { sites: axSelected.value, include_credentials: withCredentials }, schema: objectSchema },
    );
    if (r.type !== "ok") {
      reportFailure(ctx, r, t("admin:connections.ax.delete_failed"), ambiguous());
      return;
    }
    const d = asObject(r.value["deleted"]);
    const bulkDeleted = t("admin:connections.ax.bulk_deleted", {
      sites: asNumber(d["sites_processed"]),
      nodes: asNumber(d["nodes"]),
    });
    showToast(bulkDeleted, "success");
    axTrees.value = {};
    axExpanded.value = {};
    await loadAxSites();
  }
  async function bulkMarkStale(): Promise<void> {
    if (axSelected.value.length === 0) return;
    const ok = await openConfirm(
      t("admin:connections.ax.bulk_mark_title", { value: axSelected.value.length }),
      "",
      false,
      t("common:actions.confirm"),
    );
    if (!ok) return;
    const r = await http.request(
      "/api/ax/bulk-mark-stale",
      { method: "POST" },
      { json: { sites: axSelected.value, include_credentials: false }, schema: objectSchema },
    );
    if (r.type !== "ok") {
      reportFailure(ctx, r, t("admin:connections.ax.mark_failed"), ambiguous());
      return;
    }
    const bulkMarked = t("admin:connections.ax.bulk_marked", { value: asNumber(r.value["marked"]) });
    showToast(bulkMarked, "success");
    axTrees.value = {};
    await loadAxSites();
  }
  async function confirmWipeAll(): Promise<void> {
    const ok = await confirmTyped(
      t("admin:connections.ax.wipe_title"),
      t("admin:connections.ax.wipe_body"),
      t("admin:connections.ax.wipe_word"),
      t("admin:connections.ax.wipe"),
    );
    if (!ok) return;
    const r = await http.request("/api/ax/all?confirm=WIPE", { method: "DELETE" }, { schema: objectSchema });
    if (r.type !== "ok") {
      reportFailure(ctx, r, t("admin:connections.ax.wipe_failed"), ambiguous());
      return;
    }
    const d = asObject(r.value["deleted"]);
    const wiped = t("admin:connections.ax.wiped", {
      nodes: asNumber(d["nodes"]),
      credentials: asNumber(d["credentials"]),
    });
    showToast(wiped, "success");
    axTrees.value = {};
    axExpanded.value = {};
    axSelected.value = [];
    await loadAxSites();
  }

  return {
    axSites,
    axSelected,
    axExpanded,
    axTrees,
    axTreeLoading,
    axLoading,
    showAxModal,
    openAxModal,
    loadAxSites,
    toggleAxSite,
    toggleSelectAllAx,
    deleteSite,
    deleteCreds,
    markStale,
    bulkDelete,
    bulkMarkStale,
    confirmWipeAll,
  };
}
