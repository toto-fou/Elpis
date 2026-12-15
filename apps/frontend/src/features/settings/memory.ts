// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/memory.ts — Settings › Memory: state of USER.md and MEMORY.md of the account (`/api/memory/state`), editing by draft, erasing. */
import { schemaReponseEtatMemoire } from "@elpis/contracts";
import type { ReponseEtatMemoire } from "@elpis/contracts";
import { computed, ref } from "vue";
import type { Ref } from "vue";

import { formatDate } from "../../platform/format";
import type { HttpClient } from "../../platform/http/client";
import { valueOrNull } from "../../platform/http/result";
import type { ApiResult } from "../../platform/http/result";
import { t } from "../../platform/i18n";
import { log } from "../../platform/log";

type MemoryKind = "user" | "memory";
const FILE_KEY: Record<MemoryKind, "user_md" | "memory_md"> = { user: "user_md", memory: "memory_md" };

interface MemoryContext {
  showToast?(message: string, type?: string): void;
  openConfirm?(title: string, message: string, danger: boolean, label?: string): Promise<boolean>;
  openChatById?(id: string): unknown;
}

/** What the module reads from the settings composition (`settings.ts`): the settings document, its snapshot, the normal close of the modal. */
interface MemoryDeps {
  readonly settings: Ref<Record<string, unknown>>;
  readonly snapshot: Ref<string>;
  readonly showSettingsModal: Ref<boolean>;
  closeSettings(): Promise<unknown> | unknown;
}

interface MemoryOrigin {
  date: string;
  label: string;
  chatId: string | null;
  canOpen: boolean;
}

const cleanEntries = (list: readonly unknown[] | undefined): string[] =>
  (list ?? []).map((e) => String(e ?? "").trim()).filter(Boolean);

function detail(r: ApiResult<unknown>): string | null {
  if (r.type === "rejected" || r.type === "forbidden" || r.type === "server" || r.type === "conflict") {
    return r.error.detail ?? "";
  }
  return null;
}

export function setupMemory(ctx: MemoryContext | null | undefined, dep: MemoryDeps, http: HttpClient) {
  const toast = (m: string, type?: string): void => ctx?.showToast?.(m, type);
  const userMemory: Ref<ReponseEtatMemoire | null> = ref(null);
  const userMemoryLoading = ref(false);
  const userMemoryError = ref("");
  const userMemoryDeleting = ref(false);
  const memoryEditing = ref(false);
  const memorySaving = ref(false);
  const memorySaveError = ref("");
  const memoryDraft: Ref<Record<MemoryKind, string[]>> = ref({ user: [], memory: [] });

  async function loadUserMemory(): Promise<void> {
    userMemoryLoading.value = true;
    userMemoryError.value = "";
    try {
      const d = valueOrNull(
        await http.request("/api/memory/state", {}, { schema: schemaReponseEtatMemoire }),
      );
      if (d) userMemory.value = d;
      else userMemoryError.value = t("settings:memory.errors.load");
    } finally {
      userMemoryLoading.value = false;
    }
  }

  const memoryFile = (kind: MemoryKind) => userMemory.value?.[FILE_KEY[kind]];
  const storedEntries = (kind: MemoryKind): string[] => memoryFile(kind)?.entries ?? [];

  function memoryOrigin(kind: MemoryKind, i: number): MemoryOrigin | null {
    const o = memoryFile(kind)?.origins?.[i];
    if (!o?.ts) return null;
    const d = new Date(o.ts * 1000);
    const sameYear = d.getFullYear() === new Date().getFullYear();
    const date = formatDate(
      d,
      sameYear ? { day: "2-digit", month: "2-digit" } : { day: "2-digit", month: "2-digit", year: "numeric" },
    );
    let label: string;
    if (o.source === "settings") label = t("settings:memory.origin.settings");
    else if (o.source === "undo") label = t("settings:memory.origin.undo");
    else if (o.chat_id && o.chat_title) label = t("settings:memory.origin.chat", { title: o.chat_title });
    else if (o.chat_id) label = t("settings:memory.origin.chat_deleted");
    else label = t("settings:memory.origin.assistant");
    return {
      date,
      label,
      chatId: o.chat_id || null,
      canOpen: !!(o.source === "tool" && o.chat_id && o.chat_exists),
    };
  }

  async function openMemoryOrigin(kind: MemoryKind, i: number): Promise<void> {
    const o = memoryOrigin(kind, i);
    if (!o?.canOpen || !o.chatId || !ctx?.openChatById) return;
    await dep.closeSettings();
    if (dep.showSettingsModal.value) return;
    ctx.openChatById(o.chatId);
  }

  function startMemoryEdit(): void {
    if (!userMemory.value) return;
    memoryDraft.value = { user: storedEntries("user").slice(), memory: storedEntries("memory").slice() };
    memorySaveError.value = "";
    memoryEditing.value = true;
  }

  function cancelMemoryEdit(): void {
    memoryEditing.value = false;
    memorySaveError.value = "";
    memoryDraft.value = { user: [], memory: [] };
  }

  const addMemoryEntry = (kind: MemoryKind): void => {
    memoryDraft.value[kind].push("");
  };
  const removeMemoryEntry = (kind: MemoryKind, i: number): void => {
    memoryDraft.value[kind].splice(i, 1);
  };

  function memoryDraftChars(kind: MemoryKind): number {
    const list = cleanEntries(memoryDraft.value[kind]);
    return list.length ? list.join("\n§\n").length : 0;
  }
  const memoryLimit = (kind: MemoryKind): number => memoryFile(kind)?.limit || 0;
  function memoryOver(kind: MemoryKind): boolean {
    const max = memoryLimit(kind);
    return !!max && memoryEditing.value && memoryDraftChars(kind) > max;
  }
  const memoryOverLimit = computed(() => memoryOver("user") || memoryOver("memory"));

  const changed = (kind: MemoryKind): boolean => {
    const before = storedEntries(kind);
    const after = cleanEntries(memoryDraft.value[kind]);
    return after.length !== before.length || after.some((e, i) => e !== before[i]);
  };
  const memoryDirty = computed(() => memoryEditing.value && (changed("user") || changed("memory")));

  async function saveMemoryEdit(): Promise<void> {
    if (memorySaving.value || !userMemory.value) return;
    const jobs: Array<{ kind: MemoryKind; entries: string[]; emptied: boolean }> = [];
    for (const kind of ["user", "memory"] as const) {
      if (!changed(kind)) continue;
      const after = cleanEntries(memoryDraft.value[kind]);
      jobs.push({ kind, entries: after, emptied: !after.length && storedEntries(kind).length > 0 });
    }
    if (!jobs.length) {
      cancelMemoryEdit();
      return;
    }
    if (jobs.some((j) => j.emptied)) {
      const ok = await ctx?.openConfirm?.(
        t("settings:memory.empty_confirm.title"),
        t("settings:memory.empty_confirm.message"),
        true,
        t("settings:memory.empty_confirm.confirm"),
      );
      if (!ok) return;
    }
    memorySaving.value = true;
    memorySaveError.value = "";
    const errors: string[] = [];
    try {
      for (const j of jobs) {
        const r = await http.request(`/api/memory/state/${j.kind}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ entries: j.entries }),
        });
        if (r.type === "ok") continue;
        const msg = detail(r);
        errors.push(
          t("settings:memory.errors.entry", {
            kind: t(j.kind === "user" ? "settings:memory.profile_short" : "settings:memory.notes"),
            reason: msg
              ? msg
              : msg === null
                ? t("settings:memory.errors.network")
                : t("settings:memory.errors.refused"),
          }),
        );
      }
    } finally {
      memorySaving.value = false;
    }
    if (errors.length) {
      memorySaveError.value = errors.join(" · ");
      return;
    }
    memoryEditing.value = false;
    memoryDraft.value = { user: [], memory: [] };
    toast(t("settings:memory.saved"), "success");
    await loadUserMemory();
  }

  async function deleteUserMemory(): Promise<void> {
    if (userMemoryDeleting.value) return;
    const ok = await ctx?.openConfirm?.(
      t("settings:memory.erase_confirm.title"),
      t("settings:memory.erase_confirm.message"),
      true,
      t("settings:memory.erase_confirm.confirm"),
    );
    if (!ok) return;
    userMemoryDeleting.value = true;
    try {
      const r = await http.request("/api/memory/state", { method: "DELETE" });
      if (r.type === "ok") {
        toast(t("settings:memory.erased"), "success");
        await loadUserMemory();
      } else {
        toast(t("settings:memory.errors.erase"), "error");
      }
    } finally {
      userMemoryDeleting.value = false;
    }
  }

  async function persistMemoryEnabled(): Promise<void> {
    const val = !!dep.settings.value.memory_enabled;
    const r = await http.request("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ memory_enabled: val }),
    });
    if (r.type !== "ok") {
      const rejected =
        r.type === "rejected" || r.type === "forbidden" || r.type === "server" || r.type === "conflict";
      toast(
        t(rejected ? "settings:preferences.failed" : "settings:preferences.network", {
          label: t("settings:memory.label"),
        }),
        "error",
      );
      return;
    }
    try {
      const s = JSON.parse(dep.snapshot.value || "{}") as Record<string, unknown>;
      s.memory_enabled = val;
      dep.snapshot.value = JSON.stringify(s);
    } catch (err) {
      log.warn("[settings] settings snapshot unreadable", err);
    }
    toast(t(val ? "settings:memory.enabled" : "settings:memory.disabled"));
  }

  return {
    userMemory,
    userMemoryLoading,
    userMemoryError,
    userMemoryDeleting,
    loadUserMemory,
    persistMemoryEnabled,
    memoryEditing,
    memorySaving,
    memorySaveError,
    memoryDraft,
    memoryOverLimit,
    memoryDirty,
    startMemoryEdit,
    cancelMemoryEdit,
    saveMemoryEdit,
    addMemoryEntry,
    removeMemoryEntry,
    memoryDraftChars,
    memoryLimit,
    memoryOver,
    memoryOrigin,
    openMemoryOrigin,
    deleteUserMemory,
  };
}
