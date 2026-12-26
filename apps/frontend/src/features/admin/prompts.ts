// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/prompts.ts — console › Models & services › Prompts: system prompt files by category (grouped list, editor, assembled preview), taken into account without a restart. */
import {
  schemaReponseApercuPrompt,
  schemaReponsePromptSysteme,
  schemaReponsePromptsSysteme,
} from "@elpis/contracts";
import type { Ref } from "vue";

import { reportFailure, reportReadFailure } from "./failure";
import type { BaseAdmin, SystemPrompt } from "./state";
import { formatDecimals } from "../../platform/format";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";

type PromptPreview = typeof schemaReponseApercuPrompt._output;

interface PromptGroup {
  id: string;
  label: TextKey;
  icon: string;
}
interface MetaPromptKeys {
  group: string;
  label: TextKey;
  icon: string;
  desc: TextKey;
  usage: TextKey;
}
interface MetaPrompt {
  group: string;
  label: string;
  icon: string;
  desc: string;
  usage: string;
}

const GROUPS: readonly PromptGroup[] = Object.freeze([
  { id: "base", label: "admin:prompts.groups.base", icon: "ph-robot" },
  { id: "compress", label: "admin:prompts.groups.compression", icon: "ph-arrows-in" },
  { id: "memory", label: "admin:prompts.groups.memory", icon: "ph-brain" },
  { id: "vision", label: "admin:prompts.groups.vision", icon: "ph-eye" },
  { id: "other", label: "admin:prompts.groups.other", icon: "ph-file-text" },
]);

const META: Readonly<Record<string, MetaPromptKeys>> = Object.freeze({
  CHATBOT_SYSTEM: {
    group: "base",
    label: "admin:prompts.meta.chatbot_system.label",
    icon: "ph-robot",
    desc: "admin:prompts.meta.chatbot_system.desc",
    usage: "admin:prompts.meta.chatbot_system.usage",
  },
  COMPRESSOR_SYSTEM: {
    group: "compress",
    label: "admin:prompts.meta.compressor_system.label",
    icon: "ph-arrows-in",
    desc: "admin:prompts.meta.compressor_system.desc",
    usage: "admin:prompts.meta.compressor_system.usage",
  },
  AX_MEMORY_HEADER: {
    group: "memory",
    label: "admin:prompts.meta.ax_memory_header.label",
    icon: "ph-brain",
    desc: "admin:prompts.meta.ax_memory_header.desc",
    usage: "admin:prompts.meta.ax_memory_header.usage",
  },
  VISION_DETECT: {
    group: "vision",
    label: "admin:prompts.meta.vision_detect.label",
    icon: "ph-scan",
    desc: "admin:prompts.meta.vision_detect.desc",
    usage: "admin:prompts.meta.vision_detect.usage",
  },
  VISION_DETECT_EDGE: {
    group: "vision",
    label: "admin:prompts.meta.vision_detect_edge.label",
    icon: "ph-scan",
    desc: "admin:prompts.meta.vision_detect_edge.desc",
    usage: "admin:prompts.meta.vision_detect_edge.usage",
  },
  VISION_DETECT_QUERY: {
    group: "vision",
    label: "admin:prompts.meta.vision_detect_query.label",
    icon: "ph-scan",
    desc: "admin:prompts.meta.vision_detect_query.desc",
    usage: "admin:prompts.meta.vision_detect_query.usage",
  },
  VISION_READ: {
    group: "vision",
    label: "admin:prompts.meta.vision_read.label",
    icon: "ph-eye",
    desc: "admin:prompts.meta.vision_read.desc",
    usage: "admin:prompts.meta.vision_read.usage",
  },
});

export function fmtBytes(n: unknown): string {
  const v = Number(n) || 0;
  if (v < 1024) return t("admin:prompts.size.bytes", { value: v });
  if (v < 1024 * 1024) return t("admin:prompts.size.kilobytes", { value: formatDecimals(v / 1024, 1) });
  if (v < 1024 ** 3) return t("admin:prompts.size.megabytes", { value: formatDecimals(v / 1024 / 1024, 1) });
  return t("admin:prompts.size.gigabytes", { value: formatDecimals(v / 1024 ** 3, 2) });
}

export function createPrompts(b: BaseAdmin) {
  const { vue, ctx, e, http } = b;
  const { computed, ref } = vue;
  const { showToast, openConfirm } = ctx;
  const { promptsSelected, promptsEditorDirty } = e;
  const promptsList: Ref<SystemPrompt[]> = ref([]);
  const promptsEditorText = ref("");
  const promptsLoading = ref(false);
  const promptsPreview: Ref<PromptPreview | null> = ref(null);
  const promptsPreviewCats: Ref<string[]> = ref([]);
  const promptsCollapsed: Ref<Set<string>> = ref(new Set());

  const promptMeta = (cat: string): MetaPrompt => {
    const m = META[cat];
    if (!m) return { group: "other", label: cat, icon: "ph-file-text", desc: "", usage: "" };
    return { ...m, label: t(m.label), desc: t(m.desc), usage: t(m.usage) };
  };
  const promptsGrouped = computed(() => {
    const perGroup: Record<string, SystemPrompt[]> = {};
    for (const it of promptsList.value || []) (perGroup[promptMeta(it.category).group] ??= []).push(it);
    return GROUPS.map((g) => ({ ...g, label: t(g.label), items: perGroup[g.id] ?? [] })).filter(
      (g) => g.items.length > 0,
    );
  });
  const isPromptGroupCollapsed = (id: string): boolean => promptsCollapsed.value.has(id);
  function togglePromptGroup(id: string): void {
    const s = new Set(promptsCollapsed.value);
    if (s.has(id)) s.delete(id);
    else s.add(id);
    promptsCollapsed.value = s;
  }

  /** List of the prompts folder; primes the preview with all the categories the first time. */
  async function loadSystemPrompts(): Promise<void> {
    promptsLoading.value = true;
    try {
      const r = await http.request("/api/admin/system-prompts", {}, { schema: schemaReponsePromptsSysteme });
      if (r.type !== "ok") {
        reportReadFailure(ctx, r, t("admin:prompts.load_failed"));
        return;
      }
      promptsList.value = r.value.items;
      if (promptsPreviewCats.value.length === 0)
        promptsPreviewCats.value = promptsList.value.map((it) => it.category);
      const first = promptsList.value[0];
      if (!promptsSelected.value && first) await selectPrompt(first.category);
      else await refreshPreview();
    } finally {
      promptsLoading.value = false;
    }
  }

  /** Loads a category into the editor (`_TEMPLATE` read-only); confirms dropping the local changes. */
  async function selectPrompt(category: string): Promise<void> {
    if (promptsEditorDirty.value) {
      const ok = await openConfirm(
        t("admin:prompts.discard_title"),
        t("admin:prompts.discard_body", { name: promptsSelected.value }),
        true,
        t("admin:prompts.discard"),
      );
      if (!ok) return;
    }
    promptsLoading.value = true;
    try {
      const url =
        category === "_TEMPLATE"
          ? "/api/admin/system-prompts/_template"
          : `/api/admin/system-prompts/${encodeURIComponent(category)}`;
      const r = await http.request(url, {}, { schema: schemaReponsePromptSysteme });
      if (r.type !== "ok") {
        reportReadFailure(ctx, r, t("admin:prompts.read_failed", { category }));
        return;
      }
      promptsSelected.value = category;
      promptsEditorText.value = r.value.content || "";
      promptsEditorDirty.value = false;
    } finally {
      promptsLoading.value = false;
    }
  }

  /** Saves the editor content then refreshes the list and the preview. */
  async function savePrompt(): Promise<boolean | undefined> {
    const cat = promptsSelected.value;
    if (!cat || cat === "_TEMPLATE") return undefined;
    if (!promptsEditorDirty.value) return undefined;
    promptsLoading.value = true;
    try {
      const r = await http.request(
        `/api/admin/system-prompts/${encodeURIComponent(cat)}`,
        { method: "PUT" },
        { json: { content: promptsEditorText.value } },
      );
      if (r.type !== "ok") {
        reportFailure(ctx, r, t("admin:prompts.save_failed"), {
          detail: true,
          ambigu: t("admin:prompts.save_unconfirmed"),
        });
        return false;
      }
      promptsEditorDirty.value = false;
      showToast(t("admin:prompts.saved", { cat }), "success");
      await loadSystemPrompts();
      await refreshPreview();
      return true;
    } finally {
      promptsLoading.value = false;
    }
  }

  /** Removes the console version of the selected prompt after confirmation: the shipped text applies again. */
  async function restorePrompt(): Promise<void> {
    const cat = promptsSelected.value;
    if (!cat || cat === "_TEMPLATE") return;
    const ok = await openConfirm(
      t("admin:prompts.restore"),
      t("admin:prompts.restore_body", { cat }),
      true,
      t("admin:prompts.restore"),
    );
    if (!ok) return;
    promptsLoading.value = true;
    try {
      const r = await http.request(`/api/admin/system-prompts/${encodeURIComponent(cat)}`, {
        method: "DELETE",
      });
      if (r.type !== "ok") {
        reportFailure(ctx, r, t("admin:prompts.restore_failed"), {
          detail: true,
          ambigu: t("admin:prompts.restore_unconfirmed"),
        });
        return;
      }
      promptsEditorDirty.value = false;
      showToast(t("admin:prompts.restored", { cat }), "success");
      await selectPrompt(cat);
      await loadSystemPrompts();
    } finally {
      promptsLoading.value = false;
    }
  }

  /** Whether the console version of a prompt replaces its shipped text. */
  const isPromptModified = (cat: string | null | undefined): boolean =>
    promptsList.value.some((it) => it.category === cat && it.modified === true);

  /** Drops the local changes and reads the disk again. */
  async function reloadPrompt(): Promise<void> {
    if (!promptsSelected.value) return;
    promptsEditorDirty.value = false;
    await selectPrompt(promptsSelected.value);
  }

  /** Assembled preview of the ticked categories; not critical, errors are swallowed. */
  async function refreshPreview(): Promise<void> {
    const cats = promptsPreviewCats.value || [];
    const qs = cats.length ? `?categories=${encodeURIComponent(cats.join(","))}` : "";
    const r = await http.request(
      `/api/admin/system-prompts/_preview${qs}`,
      {},
      { schema: schemaReponseApercuPrompt },
    );
    if (r.type === "ok") promptsPreview.value = r.value;
    else reportReadFailure(ctx, r, t("admin:prompts.preview_failed"));
  }

  return {
    promptsList,
    promptsSelected,
    promptsEditorText,
    promptsEditorDirty,
    promptsLoading,
    promptsPreview,
    promptsPreviewCats,
    loadSystemPrompts,
    selectPrompt,
    savePrompt,
    reloadPrompt,
    restorePrompt,
    isPromptModified,
    refreshPreview,
    promptsGrouped,
    isPromptGroupCollapsed,
    togglePromptGroup,
    promptMeta,
    fmtBytes,
  };
}
