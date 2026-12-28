// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/memory.ts — long-term memory (`/api/memory/state`): reading, editing by draft, erasing; the account's in Settings › Memory, a project's on its page. */
import { schemaReponseEtatMemoire } from "@elpis/contracts";
import type { ReponseEtatMemoire } from "@elpis/contracts";
import { computed, reactive, ref } from "vue";
import type { Ref, ShallowUnwrapRef } from "vue";

import { formatDate } from "../../platform/format";
import type { HttpClient } from "../../platform/http/client";
import { valueOrNull } from "../../platform/http/result";
import type { ApiResult } from "../../platform/http/result";
import { t } from "../../platform/i18n";
import { chatTitle } from "../../utils/chat-title";
import { log } from "../../platform/log";

export type MemoryKind = "user" | "memory";
const FILE_KEY: Record<MemoryKind, "user_md" | "memory_md"> = { user: "user_md", memory: "memory_md" };

interface MemoryContext {
  showToast?(message: string, type?: string): void;
  openConfirm?(title: string, message: string, danger: boolean, label?: string): Promise<boolean>;
}

/** What the module reads from the settings composition (`settings.ts`): the settings document, its snapshot, the normal close of the modal. */
interface MemoryDeps {
  readonly settings: Ref<Record<string, unknown>>;
  readonly snapshot: Ref<string>;
  readonly showSettingsModal: Ref<boolean>;
  closeSettings(): Promise<unknown> | unknown;
}

/** Which memory is shown: its stores, the project it belongs to, how a chat is opened from a note. */
interface MemoryTarget {
  readonly kinds: readonly MemoryKind[];
  /** Project of the memory; absent: the account. */
  readonly projectId?: string;
  openChat(id: string): unknown;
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

/** Reading, editing and erasing of one memory. */
export function createMemory(ctx: MemoryContext | null | undefined, target: MemoryTarget, http: HttpClient) {
  const query = target.projectId === undefined ? "" : `?project_id=${target.projectId}`;
  const url = (path = ""): string => `/api/memory/state${path}${query}`;
  const toast = (m: string, type?: string): void => ctx?.showToast?.(m, type);
  const userMemory: Ref<ReponseEtatMemoire | null> = ref(null);
  const userMemoryLoading = ref(false);
  const userMemoryError = ref("");
  const userMemoryDeleting = ref(false);
  const memoryEditing = ref(false);
  const memorySaving = ref(false);
  const memorySaveError = ref("");
  /** Notes being typed, by folder: they survive leaving the page. */
  const noteDrafts = new Map<string, { title: string; details: string }>();
  const noteDraft = (folder: string): { title: string; details: string } => {
    const draft = noteDrafts.get(folder) ?? reactive({ title: "", details: "" });
    noteDrafts.set(folder, draft);
    return draft;
  };
  const dropNoteDraft = (folder: string): void => void noteDrafts.delete(folder);
  const memoryDraft: Ref<Record<MemoryKind, string[]>> = ref({ user: [], memory: [] });

  async function loadUserMemory(): Promise<void> {
    userMemoryLoading.value = true;
    userMemoryError.value = "";
    try {
      const d = valueOrNull(await http.request(url(), {}, { schema: schemaReponseEtatMemoire }));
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
    else if (o.chat_id && (o.chat_title || o.chat_exists))
      label = t("settings:memory.origin.chat", { title: chatTitle(o.chat_title) });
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
    if (o?.canOpen && o.chatId) await target.openChat(o.chatId);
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
  const editMemoryEntry = (kind: MemoryKind, i: number, text: string): void => {
    memoryDraft.value[kind][i] = text;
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
  const memoryOverLimit = computed(() => target.kinds.some(memoryOver));

  const changed = (kind: MemoryKind): boolean => {
    const before = storedEntries(kind);
    const after = cleanEntries(memoryDraft.value[kind]);
    return after.length !== before.length || after.some((e, i) => e !== before[i]);
  };
  const memoryDirty = computed(() => memoryEditing.value && target.kinds.some(changed));

  async function saveMemoryEdit(): Promise<void> {
    if (memorySaving.value || !userMemory.value) return;
    const jobs: Array<{ kind: MemoryKind; entries: string[]; emptied: boolean }> = [];
    for (const kind of target.kinds) {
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
        const r = await http.request(url(`/${j.kind}`), {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ entries: j.entries, before: storedEntries(j.kind) }),
        });
        if (r.type === "ok") continue;
        const msg = detail(r);
        errors.push(
          t("settings:memory.errors.entry", {
            kind: t(j.kind === "user" ? "settings:memory.profile_short" : "settings:memory.notes"),
            reason:
              msg === "memory_changed"
                ? t("settings:memory.errors.changed")
                : msg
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

  /** Adds one note without opening the edit; `false`: refused, the reason is in `memorySaveError`. */
  async function addNote(text: string): Promise<boolean> {
    // The assistant may have written since the page was read.
    await loadUserMemory();
    memoryDraft.value = { user: storedEntries("user").slice(), memory: [...storedEntries("memory"), text] };
    await saveMemoryEdit();
    return !memorySaveError.value;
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
      const r = await http.request(url(), { method: "DELETE" });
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

  return {
    userMemory,
    userMemoryLoading,
    userMemoryError,
    userMemoryDeleting,
    loadUserMemory,
    memoryEditing,
    memorySaving,
    memorySaveError,
    memoryDraft,
    memoryOverLimit,
    memoryDirty,
    startMemoryEdit,
    cancelMemoryEdit,
    saveMemoryEdit,
    noteDraft,
    dropNoteDraft,
    addNote,
    addMemoryEntry,
    editMemoryEntry,
    removeMemoryEntry,
    memoryDraftChars,
    memoryLimit,
    memoryOver,
    memoryOrigin,
    openMemoryOrigin,
    deleteUserMemory,
  };
}

/** What the shared memory components read. */
export type MemoryView = ShallowUnwrapRef<ReturnType<typeof createMemory>>;

/** Settings › Memory: the account's memory and its switch. */
export function setupMemory(
  ctx: (MemoryContext & { openChatById?(id: string): unknown }) | null | undefined,
  dep: MemoryDeps,
  http: HttpClient,
) {
  const toast = (m: string, type?: string): void => ctx?.showToast?.(m, type);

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

  const openChat = async (id: string): Promise<void> => {
    await dep.closeSettings();
    if (!dep.showSettingsModal.value) ctx?.openChatById?.(id);
  };
  return { ...createMemory(ctx, { kinds: ["user", "memory"], openChat }, http), persistMemoryEnabled };
}
