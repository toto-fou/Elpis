// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/archives.ts — Settings › Archives and data: archived chats (restore, grouped delete), emptying chats and the development space. */
import { schemaListeChats, schemaReponseSuppressions } from "@elpis/contracts";
import type { ResumeChat } from "@elpis/contracts";
import type { Ref } from "vue";
import { z } from "zod";

import type { ApiResult } from "../../platform/http/result";
import { failureMessage } from "../../platform/http/result";
import { t } from "../../platform/i18n";
import type { SettingsContext, VueApi } from "./types";

/** Number of items deleted; when absent, the response is still accepted (the action happened). */
const schemaDeleted = z.looseObject({ deleted: z.number().optional() });

export function createArchives(vue: VueApi, ctx: SettingsContext) {
  const { ref } = vue;
  const { showToast, openConfirm, http } = ctx;
  const archivesList: Ref<ResumeChat[]> = ref([]);
  const archiveSelectMode = ref(false);
  const archiveSelected: Ref<string[]> = ref([]);

  /** Failure message of an action, unless the session ended (already announced) or the response is stale. */
  function reportFailure(r: ApiResult<unknown>, fallback: string): void {
    const message = failureMessage(r, fallback);
    if (message !== null) showToast(message, "error");
  }

  async function loadArchives(): Promise<void> {
    const r = await http.request("/api/saved/chats?archived=1", {}, { schema: schemaListeChats });
    if (r.type === "ok") archivesList.value = r.value.items;
    else reportFailure(r, t("settings:archives.errors.list_unavailable"));
  }

  async function restoreArchive(id: string): Promise<void> {
    const r = await http.request(`/api/saved/chats/${id}/unarchive`, { method: "POST" });
    if (r.type === "ok") {
      void loadArchives();
      void ctx.loadChatsList?.();
    } else reportFailure(r, t("settings:archives.errors.restore_failed"));
  }

  async function deleteArchive(id: string, title?: string): Promise<void> {
    const confirmed = await openConfirm(
      t("settings:archives.delete_chat_title"),
      title || "",
      true,
      t("common:actions.delete"),
    );
    if (!confirmed) return;
    const r = await http.request(`/api/saved/chats/${id}`, { method: "DELETE" });
    if (r.type === "ok") {
      ctx.leaveDeletedChats?.([id]);
      void loadArchives();
    } else reportFailure(r, t("settings:archives.errors.delete_failed"));
  }

  function toggleArchiveSelect(id: string): void {
    const i = archiveSelected.value.indexOf(id);
    if (i >= 0) archiveSelected.value.splice(i, 1);
    else archiveSelected.value.push(id);
  }

  /** Grouped unarchive: loops over the single route (idempotent, no batch route). */
  async function unarchiveSelectedArchives(): Promise<void> {
    const ids = archiveSelected.value.slice();
    if (!ids.length) return;
    let ok = 0;
    for (const id of ids) {
      const r = await http.request(`/api/saved/chats/${id}/unarchive`, { method: "POST" });
      if (r.type === "ok") ok++;
    }
    showToast(
      ok === ids.length
        ? t("settings:archives.restored", { count: ok })
        : t("settings:archives.restored_partial", { ok, count: ids.length }),
      ok === ids.length ? "success" : "error",
    );
    archiveSelected.value = [];
    archiveSelectMode.value = false;
    void loadArchives();
    void ctx.loadChatsList?.();
  }

  async function deleteSelectedArchives(): Promise<void> {
    const confirmed = await openConfirm(
      t("settings:archives.delete_selected.title", { count: archiveSelected.value.length }),
      t("settings:archives.delete_selected.message"),
      true,
    );
    if (!confirmed) return;
    const r = await http.request(
      "/api/saved/chats/delete-batch",
      { method: "POST" },
      { json: { ids: archiveSelected.value }, schema: schemaReponseSuppressions },
    );
    if (r.type === "ok") {
      showToast(t("settings:archives.delete_selected.done", { count: r.value.deleted }));
      ctx.leaveDeletedChats?.(archiveSelected.value);
      archiveSelected.value = [];
      archiveSelectMode.value = false;
      void loadArchives();
    } else reportFailure(r, t("settings:archives.errors.delete_failed"));
  }

  async function clearSandbox(): Promise<void> {
    const confirmed = await openConfirm(
      t("settings:archives.clear_sandbox.title"),
      t("settings:archives.clear_sandbox.message"),
      true,
      t("settings:archives.delete_all"),
    );
    if (!confirmed) return;
    const r = await http.request("/api/sandbox/clear", { method: "POST" }, { schema: schemaDeleted });
    if (r.type === "ok") {
      showToast(t("settings:archives.clear_sandbox.done", { count: r.value.deleted ?? 0 }));
      void ctx.loadSandboxFiles?.();
      void ctx.checkExternalModsSoon?.(0);
    } else reportFailure(r, t("settings:archives.clear_sandbox.failed"));
  }

  async function clearAllChats(): Promise<void> {
    const confirmed = await openConfirm(
      t("settings:archives.clear_chats.title"),
      t("settings:archives.clear_chats.message"),
      true,
      t("settings:archives.delete_all"),
    );
    if (!confirmed) return;
    const r = await http.request("/api/saved/chats/clear-all", { method: "POST" }, { schema: schemaDeleted });
    if (r.type === "ok") {
      showToast(t("settings:archives.clear_chats.done", { count: r.value.deleted ?? 0 }));
      ctx.leaveDeletedChats?.();
      void ctx.loadChatsList?.();
    } else reportFailure(r, t("settings:archives.errors.delete_failed"));
  }

  /** Reset when Settings close. */
  function resetOnClose(): void {
    archiveSelectMode.value = false;
    archiveSelected.value = [];
  }

  return {
    archivesList,
    archiveSelectMode,
    archiveSelected,
    loadArchives,
    restoreArchive,
    deleteArchive,
    toggleArchiveSelect,
    unarchiveSelectedArchives,
    deleteSelectedArchives,
    clearSandbox,
    clearAllChats,
    resetOnClose,
  };
}
