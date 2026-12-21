// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/ax.ts — AX memory (sites visited by the assistant browser): list, ASCII tree, deletions and "stale" marking, single or grouped. */
import type { Ref } from "vue";

import { asNumber, asObject } from "../../utils/json-read";
import { createAxMemory } from "../chat/modals/ax-memory";
import { objectSchema, reportFailure } from "./failure";
import type { BaseAdmin } from "./state";
import { t } from "../../platform/i18n";

const ambiguous = () => ({ ambigu: t("admin:connections.ax.unconfirmed") });

export function createAx(b: BaseAdmin) {
  const { vue, ctx, http } = b;
  const { ref } = vue;
  const { showToast, openConfirm } = ctx;
  const confirmTyped = (title: string, message: string, word: string, label: string): Promise<boolean> =>
    ctx.openTypedConfirm
      ? ctx.openTypedConfirm(title, message, word, label)
      : openConfirm(title, message, true, label);
  const memory = createAxMemory(b);
  const { axSites, axExpanded, axTrees, toggleAxSite } = memory;
  const axSelected: Ref<string[]> = ref([]);

  async function loadAxSites(): Promise<void> {
    if (await memory.loadAxSites()) axSelected.value = [];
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
    ...memory,
    axSelected,
    loadAxSites,
    toggleSelectAllAx,
    deleteSite,
    deleteCreds,
    markStale,
    bulkDelete,
    bulkMarkStale,
    confirmWipeAll,
  };
}
