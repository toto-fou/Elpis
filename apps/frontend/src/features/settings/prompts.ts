// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/prompts.ts — Settings › Prompts: saved prompts, shortcut templates, received shared prompts, inbox and share window. */
import {
  schemaReponseBoiteReception,
  schemaReponseComptesLite,
  schemaReponseModelesPrompt,
  schemaReponsePrompts,
  schemaReponsePromptsPartages,
  schemaReponseSuppressionPrompts,
} from "@elpis/contracts";
import type { ModelePrompt, Prompt, PromptPartage, ReponseComptesLite } from "@elpis/contracts";
import type { Ref } from "vue";

import { compareText, formatDate, formatDateTime } from "../../platform/format";
import { failureMessage } from "../../platform/http/result";
import type { ApiResult } from "../../platform/http/result";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { templateSummary } from "../templates/labels";
import { readTemplate, separateLists, validShortcut } from "../templates/syntax";
import { foldText } from "./help-render";
import type { SettingsContext, SettingsRefs, VueApi } from "./types";
import { log } from "../../platform/log";

type PromptSortMode = "newest" | "oldest" | "title";

interface TemplateForm {
  id: number | null;
  name: string;
  title: string;
  content: string;
}

type LiteUser = ReponseComptesLite["users"][number];
interface LiteGroup {
  id: number;
  name: string;
}
interface GroupView {
  groupLabel: string | null;
  users: LiteUser[];
}

/** Ready-made templates offered to start from. */
const EXAMPLES = [
  {
    name: "settings:templates.examples.summary.name",
    title: "settings:templates.examples.summary.title",
    content: "settings:templates.examples.summary.content",
  },
  {
    name: "settings:templates.examples.translation.name",
    title: "settings:templates.examples.translation.title",
    content: "settings:templates.examples.translation.content",
  },
  {
    name: "settings:templates.examples.email.name",
    title: "settings:templates.examples.email.title",
    content: "settings:templates.examples.email.content",
  },
  {
    name: "settings:templates.examples.review.name",
    title: "settings:templates.examples.review.title",
    content: "settings:templates.examples.review.content",
  },
] as const satisfies readonly Record<"name" | "title" | "content", TextKey>[];

interface PromptLinks {
  closeSettings(): Promise<void>;
}

/** Case- and accent-insensitive, character by character (indexes stay valid in the original text). */
function normalizeText(s: unknown): string {
  let out = "";
  for (const c of String(s ?? "")) {
    const d = c.normalize("NFD").replace(/[̀-ͯ]/g, "");
    out += d || c;
  }
  return out.toLowerCase();
}

/** Shortcut proposed from a title: « Résumé d'un texte » becomes « resume-d-un-texte ». */
function slugTemplate(s: string): string {
  return normalizeText(s)
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-")
    .slice(0, 40)
    .replace(/-+$/, "");
}

function notify(name: string): void {
  try {
    window.dispatchEvent(new Event(name));
  } catch (err) {
    log.debug("[settings] event not dispatched", err);
  }
}

export function createPrompts(
  vue: VueApi,
  refs: SettingsRefs,
  ctx: SettingsContext,
  showSettingsModal: Ref<boolean>,
  links: PromptLinks,
) {
  const { computed, nextTick, ref, watch } = vue;
  const { showToast, openConfirm, openPrompt, http } = ctx;
  const { inputMessage, inputRef } = refs;

  const savedPromptsList: Ref<Prompt[]> = ref([]);
  const promptSearch = ref("");
  const promptSort: Ref<PromptSortMode> = ref("newest");
  const promptOpen: Ref<Record<string, boolean>> = ref({});

  const togglePrompt = (id: number | string): void => {
    promptOpen.value = { ...promptOpen.value, [id]: !promptOpen.value[id] };
  };

  /** Failure message of a call, unless the session ended (already announced) or the response is stale. */
  function failure(r: ApiResult<unknown>, fallback: string, detail = false): void {
    const message = failureMessage(r, fallback, { detail });
    if (message !== null) showToast(message, "error");
  }

  async function loadSavedPrompts(): Promise<void> {
    const r = await http.request("/api/prompts", {}, { schema: schemaReponsePrompts });
    if (r.type === "ok") savedPromptsList.value = r.value.items;
    else failure(r, t("settings:prompts.errors.list_unavailable"));
  }

  /** Copies the prompt as is (source text, never rendered as Markdown); falls back to `execCommand` outside a secure context. */
  async function copyPrompt(content: string): Promise<void> {
    if (!content) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(content);
      } else {
        const ta = document.createElement("textarea");
        ta.value = content;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      showToast(t("settings:prompts.copied"));
    } catch (e) {
      showToast(t("settings:prompts.copy_failed", { message: e instanceof Error ? e.message : "" }), "error");
    }
  }

  const visiblePrompts = computed(() => {
    const q = normalizeText(promptSearch.value).trim();
    let items = savedPromptsList.value.slice();
    if (q) items = items.filter((p) => normalizeText((p.title || "") + " " + (p.content || "")).includes(q));
    const mode = promptSort.value;
    items.sort((a, b) => {
      if (mode === "title")
        return compareText(String(a.title || ""), String(b.title || ""), { sensitivity: "base" });
      const ta = Number(a.created_at) || 0;
      const tb = Number(b.created_at) || 0;
      return mode === "oldest" ? ta - tb : tb - ta;
    });
    return items;
  });

  function promptDate(ts: unknown): string {
    if (!ts) return "";
    try {
      return formatDate(Number(ts) * 1000, { day: "2-digit", month: "short", year: "numeric" });
    } catch (err) {
      if (!(err instanceof RangeError)) throw err;
      return "";
    }
  }
  function promptDateFull(ts: unknown): string {
    if (!ts) return "";
    try {
      return formatDateTime(Number(ts) * 1000);
    } catch (err) {
      if (!(err instanceof RangeError)) throw err;
      return "";
    }
  }

  /** Excerpt centred on the match (empty if found by the title or if the lengths differ). */
  function promptExcerpt(p: Pick<Prompt, "content"> | null | undefined): string {
    const q = normalizeText(promptSearch.value).trim();
    if (!q) return "";
    const raw = String(p?.content ?? "");
    const norm = normalizeText(raw);
    const i = norm.indexOf(q);
    if (i < 0 || norm.length !== raw.length) return "";
    const start = Math.max(0, i - 35);
    const end = Math.min(raw.length, i + q.length + 55);
    return (
      (start > 0 ? "…" : "") +
      raw.slice(start, end).replace(/\s+/g, " ").trim() +
      (end < raw.length ? "…" : "")
    );
  }

  async function saveThisPrompt(content: string): Promise<void> {
    const title = await openPrompt(t("settings:prompts.save_title"), "");
    if (!title) return;
    const r = await http.request("/api/prompts", { method: "POST" }, { json: { title, content } });
    if (r.type !== "ok") failure(r, t("settings:prompts.errors.save_failed"));
    notify("prompts:changed");
  }

  async function deleteSavedPrompt(id: number, title?: string): Promise<void> {
    const confirmed = await openConfirm(
      t("settings:prompts.delete_title"),
      title || "",
      true,
      t("common:actions.delete"),
    );
    if (!confirmed) return;
    const r = await http.request(`/api/prompts/${id}`, { method: "DELETE" });
    if (r.type !== "ok") failure(r, t("settings:prompts.errors.delete_failed"));
    void loadSavedPrompts();
    notify("prompts:changed");
  }

  /** Closes Settings through the official path before inserting; a refusal to discard: nothing is inserted. */
  async function insert(content: string): Promise<void> {
    inputMessage.value = content;
    void nextTick(() => {
      void ctx.autoResize?.();
      inputRef.value?.focus();
    });
  }
  async function usePrompt(content: string): Promise<void> {
    await links.closeSettings();
    if (showSettingsModal.value) return;
    await insert(content);
  }

  // ── Templates ────────────────────────────────────────────────────────────
  const promptsView: Ref<"saved" | "templates"> = ref("saved");
  const templatesList: Ref<ModelePrompt[]> = ref([]);
  const templateSearch = ref("");
  const templateOpen: Ref<Record<string, boolean>> = ref({});
  const templateForm: Ref<TemplateForm | null> = ref(null);
  const templateFormSnap = ref("");
  /** Changes with each template opened: the form starts again from it. */
  const templateFormKey = ref(0);
  const templateSaving = ref(false);
  const templateFormError = ref("");
  const templateDirty = computed(
    () => !!templateForm.value && JSON.stringify(templateForm.value) !== templateFormSnap.value,
  );
  const templateExamples = computed(() =>
    EXAMPLES.map((x) => ({
      name: t(x.name),
      title: t(x.title),
      content: t(x.content, { open: "{{", close: "}}" }),
    })).map((x) => ({ ...x, summary: templateSummary(readTemplate(x.content)) })),
  );

  async function loadPromptTemplates(): Promise<void> {
    const r = await http.request("/api/prompt-templates", {}, { schema: schemaReponseModelesPrompt });
    if (r.type === "ok") templatesList.value = r.value.items;
    else failure(r, t("settings:prompts.errors.templates_unavailable"));
  }

  const readTemplates = computed(() =>
    templatesList.value
      .map((tpl) => {
        const reading = readTemplate(separateLists(tpl.content));
        return {
          ...tpl,
          summary: templateSummary(reading),
          flawed: reading.tokens.some((x) => x.mistake),
          search: foldText(`${tpl.name} ${tpl.title} ${tpl.content}`),
        };
      })
      .sort((a, b) => compareText(a.name, b.name)),
  );
  const visibleTemplates = computed(() => {
    const q = foldText(templateSearch.value).trim();
    return readTemplates.value.filter((tpl) => tpl.search.includes(q));
  });

  const toggleTemplate = (id: number | string): void => {
    templateOpen.value = { ...templateOpen.value, [id]: !templateOpen.value[id] };
  };

  function openTemplateForm(data: Partial<TemplateForm>): void {
    promptsView.value = "templates";
    templateForm.value = {
      id: data.id || null,
      name: data.name || "",
      title: data.title || "",
      content: separateLists((data.content || "").replace(/\r\n?/g, "\n")),
    };
    templateFormSnap.value = JSON.stringify(templateForm.value);
    templateFormError.value = "";
    templateFormKey.value++;
  }
  /** True when the open form has nothing to lose, or once the user gives up its changes. */
  async function canLeaveTemplate(): Promise<boolean> {
    return (
      !templateDirty.value ||
      openConfirm(
        t("settings:prompts.discard_template.title"),
        t("settings:prompts.discard_template.message"),
        true,
        t("settings:prompts.discard_template.confirm"),
      )
    );
  }
  async function startNewTemplate(): Promise<void> {
    if (await canLeaveTemplate()) openTemplateForm({});
  }
  async function editTemplate(tpl: ModelePrompt | null | undefined): Promise<void> {
    if (tpl && (await canLeaveTemplate())) openTemplateForm(tpl);
  }
  /** Example chosen in an empty list or form: what the form already holds is kept. */
  function useTemplateExample({ name, title, content }: Omit<TemplateForm, "id">): void {
    templateTitleBlur();
    const form = templateForm.value;
    if (!form) openTemplateForm({ name, title, content });
    else Object.assign(form, { name: form.name || name, title: form.title || title, content });
  }
  async function templateFromPrompt(p: Pick<Prompt, "title" | "content"> | null | undefined): Promise<void> {
    if (!p || !(await canLeaveTemplate())) return;
    openTemplateForm({ name: slugTemplate(p.title), title: p.title, content: p.content });
  }
  function templateTitleBlur(): void {
    const f = templateForm.value;
    if (f && !f.id && !f.name.trim() && f.title.trim()) f.name = slugTemplate(f.title);
  }

  async function cancelTemplateEdit(): Promise<void> {
    if (!(await canLeaveTemplate())) return;
    templateForm.value = null;
    templateFormError.value = "";
  }

  /** Shows the window that fills in the template being written, with nothing saved or inserted. */
  function testTemplate(): void {
    if (templateForm.value) ctx.openTemplate?.({ ...templateForm.value }, true);
  }

  async function saveTemplate(): Promise<void> {
    const f = templateForm.value;
    if (!f || templateSaving.value) return;
    const name = String(f.name || "")
      .trim()
      .replace(/^\//, "")
      .toLowerCase();
    if (!validShortcut(name)) {
      templateFormError.value = t("settings:prompts.errors.shortcut");
      return;
    }
    if (!String(f.content || "").trim()) {
      templateFormError.value = t("settings:prompts.errors.content_required");
      return;
    }
    templateSaving.value = true;
    templateFormError.value = "";
    try {
      const r = await http.request(
        f.id ? `/api/prompt-templates/${f.id}` : "/api/prompt-templates",
        { method: f.id ? "PUT" : "POST" },
        { json: { name, title: f.title || "", content: f.content } },
      );
      if (r.type === "ok") {
        showToast(
          f.id ? t("settings:prompts.template_updated") : t("settings:prompts.template_created", { name }),
          "success",
        );
        templateForm.value = null;
        await loadPromptTemplates();
        notify("templates:changed");
      } else {
        templateFormError.value =
          failureMessage(r, t("settings:prompts.errors.save_refused"), {
            detail: true,
            unconfirmed: t("settings:prompts.errors.save_unconfirmed"),
          }) ?? templateFormError.value;
      }
    } finally {
      templateSaving.value = false;
    }
  }

  async function deleteTemplate(tpl: ModelePrompt | null | undefined): Promise<void> {
    if (!tpl) return;
    const ok = await openConfirm(
      t("settings:prompts.delete_template_title"),
      // eslint-disable-next-line elpis/no-ui-literal -- the command as the user types it, not a sentence
      "/template " + tpl.name,
      true,
      t("common:actions.delete"),
    );
    if (!ok) return;
    const r = await http.request(`/api/prompt-templates/${tpl.id}`, { method: "DELETE" });
    if (r.type === "ok") {
      if (templateForm.value?.id === tpl.id) templateForm.value = null;
      await loadPromptTemplates();
      notify("templates:changed");
    } else {
      const message = failureMessage(r, t("settings:prompts.errors.delete_refused"), {
        unconfirmed: t("settings:prompts.errors.delete_unconfirmed"),
      });
      if (message !== null) showToast(message, "error");
    }
  }

  /** « Insert »: same path as « /template » in the chat, after Settings close. */
  async function insertTemplate(tpl: ModelePrompt): Promise<void> {
    await links.closeSettings();
    if (showSettingsModal.value) return;
    ctx.openTemplate?.(tpl);
  }

  // ── Received shared prompts and inbox ───────────────────────────────────
  const showSharedPrompts = ref(false);
  const sharedPromptsList: Ref<PromptPartage[]> = ref([]);
  const inboxCount = ref(0);
  const sharedSelectMode = ref(false);
  const sharedSelected: Ref<number[]> = ref([]);
  let inboxTimer: ReturnType<typeof setInterval> | null = null;

  async function loadSharedPrompts(): Promise<void> {
    const r = await http.request("/api/prompts/shared", {}, { schema: schemaReponsePromptsPartages });
    if (r.type === "ok") sharedPromptsList.value = r.value.items;
    else failure(r, t("settings:prompts.errors.shared_unavailable"));
  }

  async function refreshInboxCount(): Promise<void> {
    // Background poll: a failure is traced by the client, with no message on screen.
    const r = await http.request("/api/inbox/count", {}, { schema: schemaReponseBoiteReception });
    if (r.type === "ok") inboxCount.value = r.value.count || 0;
  }

  function startInboxPolling(): void {
    void refreshInboxCount();
    if (inboxTimer) clearInterval(inboxTimer);
    inboxTimer = setInterval(() => {
      if (document.visibilityState === "visible") void refreshInboxCount();
    }, 30000);
  }
  function stopInboxPolling(): void {
    if (inboxTimer) {
      clearInterval(inboxTimer);
      inboxTimer = null;
    }
  }

  async function useSharedPrompt(content: string): Promise<void> {
    showSharedPrompts.value = false;
    if (showSettingsModal.value) {
      await links.closeSettings();
      if (showSettingsModal.value) return;
    }
    await insert(content);
  }

  async function deleteSharedPrompt(
    id: number,
    event: Event | null | undefined,
    title?: string,
  ): Promise<void> {
    if (event) event.stopPropagation();
    const confirmed = await openConfirm(
      t("settings:prompts.delete_share_title"),
      title || "",
      true,
      t("common:actions.delete"),
    );
    if (!confirmed) return;
    const r = await http.request(`/api/prompts/shared/${id}`, { method: "DELETE" });
    if (r.type === "ok") {
      void loadSharedPrompts();
      void refreshInboxCount();
    } else failure(r, t("settings:prompts.errors.delete_share_failed"));
  }

  async function clearAllSharedPrompts(): Promise<void> {
    const n = sharedPromptsList.value.length;
    const confirmed = await openConfirm(
      t("settings:prompts.clear_shared.title"),
      n ? t("settings:prompts.clear_shared.message", { count: n }) : "",
      true,
      t("settings:prompts.clear_shared.confirm"),
    );
    if (!confirmed) return;
    const r = await http.request("/api/prompts/shared/all", { method: "DELETE" });
    if (r.type === "ok") {
      void loadSharedPrompts();
      void refreshInboxCount();
    } else failure(r, t("settings:prompts.errors.clear_shared_failed"));
  }

  const toggleSharedSelect = (id: number): void => {
    const i = sharedSelected.value.indexOf(id);
    if (i >= 0) sharedSelected.value.splice(i, 1);
    else sharedSelected.value.push(id);
  };

  async function deleteSelectedSharedPrompts(): Promise<void> {
    const confirmed = await openConfirm(
      t("settings:prompts.delete_selected.title", { count: sharedSelected.value.length }),
      "",
      true,
    );
    if (!confirmed) return;
    const r = await http.request(
      "/api/prompts/shared/delete-batch",
      { method: "POST" },
      { json: { ids: sharedSelected.value }, schema: schemaReponseSuppressionPrompts },
    );
    if (r.type === "ok") {
      showToast(t("settings:prompts.delete_selected.done", { count: r.value.deleted }));
      sharedSelected.value = [];
      sharedSelectMode.value = false;
      void loadSharedPrompts();
    } else failure(r, t("settings:prompts.errors.delete_selected_failed"));
  }

  // ── Share window ────────────────────────────────────────────────────────
  const isShareModalOpen = ref(false);
  const promptToShare: Ref<Prompt | null> = ref(null);
  const allUsersLite: Ref<LiteUser[]> = ref([]);
  const myGroups: Ref<LiteGroup[]> = ref([]);
  const selectedGroupFilter: Ref<number | null> = ref(null);
  const shareTargetUsers: Ref<number[]> = ref([]);
  const selectAllUsers = ref(false);
  const shareSending = ref(false);

  /** `[{groupLabel, users}]` for the grouped display, or a flat list when a filter is active. */
  const groupedShareUsers = computed<GroupView[]>(() => {
    const users = allUsersLite.value;
    if (selectedGroupFilter.value) {
      const gname = myGroups.value.find((g) => g.id === selectedGroupFilter.value)?.name;
      const filtered = gname ? users.filter((u) => u.groups && u.groups.split(", ").includes(gname)) : users;
      return [{ groupLabel: gname || t("settings:prompts.group"), users: filtered }];
    }
    if (!myGroups.value.length) return [{ groupLabel: null, users }];
    const groups: Record<string, LiteUser[]> = {};
    const ungrouped: LiteUser[] = [];
    users.forEach((u) => {
      const gs = u.groups ? u.groups.split(", ").filter(Boolean) : [];
      if (!gs.length) {
        ungrouped.push(u);
        return;
      }
      gs.forEach((g) => (groups[g] ??= []).push(u));
    });
    const result: GroupView[] = Object.entries(groups)
      .sort(([a], [b]) => compareText(a, b))
      .map(([label, us]) => ({
        groupLabel: label,
        users: us.sort((a, b) => compareText(a.username, b.username)),
      }));
    if (ungrouped.length) result.push({ groupLabel: t("settings:prompts.no_group"), users: ungrouped });
    return result;
  });
  const filteredShareUsers = computed(() => groupedShareUsers.value.flatMap((g) => g.users));

  async function openShareModal(prompt: Prompt): Promise<void> {
    promptToShare.value = prompt;
    shareTargetUsers.value = [];
    selectAllUsers.value = false;
    selectedGroupFilter.value = null;
    isShareModalOpen.value = true;
    const r = await http.request("/api/users/lite", {}, { schema: schemaReponseComptesLite });
    if (r.type === "ok") {
      allUsersLite.value = r.value.users;
      myGroups.value = r.value.my_groups;
    } else failure(r, t("settings:prompts.errors.recipients_unavailable"));
  }

  function toggleSelectAllUsers(): void {
    shareTargetUsers.value = selectAllUsers.value ? filteredShareUsers.value.map((u) => u.id) : [];
  }
  watch(shareTargetUsers, (value) => {
    selectAllUsers.value =
      filteredShareUsers.value.length > 0 && value.length === filteredShareUsers.value.length;
  });

  async function confirmShare(): Promise<void> {
    if (shareTargetUsers.value.length === 0 || !promptToShare.value || shareSending.value) return;
    shareSending.value = true;
    try {
      const r = await http.request(
        "/api/prompts/share",
        { method: "POST" },
        { json: { prompt_id: promptToShare.value.id, user_ids: shareTargetUsers.value } },
      );
      if (r.type === "ok") {
        showToast(t("settings:prompts.shared"));
        isShareModalOpen.value = false;
      } else {
        const message = failureMessage(r, t("settings:prompts.errors.share_failed"), {
          detail: true,
          unconfirmed: t("settings:prompts.errors.share_unconfirmed"),
        });
        if (message !== null) showToast(message, "error");
      }
    } finally {
      shareSending.value = false;
    }
  }

  /** Reset when Settings close (search, expansions, selection). */
  function resetOnClose(): void {
    sharedSelectMode.value = false;
    sharedSelected.value = [];
    promptSearch.value = "";
    promptOpen.value = {};
    templateForm.value = null;
    templateFormError.value = "";
  }

  return {
    savedPromptsList,
    promptSearch,
    promptSort,
    promptOpen,
    visiblePrompts,
    togglePrompt,
    promptDate,
    promptDateFull,
    promptExcerpt,
    copyPrompt,
    loadSavedPrompts,
    saveThisPrompt,
    deleteSavedPrompt,
    usePrompt,
    promptsView,
    templatesList,
    templateSearch,
    templateOpen,
    templateForm,
    templateSaving,
    templateFormError,
    templateDirty,
    templateFormKey,
    templateExamples,
    visibleTemplates,
    toggleTemplate,
    loadPromptTemplates,
    startNewTemplate,
    editTemplate,
    useTemplateExample,
    testTemplate,
    templateFromPrompt,
    templateTitleBlur,
    cancelTemplateEdit,
    saveTemplate,
    deleteTemplate,
    insertTemplate,
    showSharedPrompts,
    sharedPromptsList,
    inboxCount,
    sharedSelectMode,
    sharedSelected,
    loadSharedPrompts,
    useSharedPrompt,
    deleteSharedPrompt,
    clearAllSharedPrompts,
    refreshInboxCount,
    startInboxPolling,
    stopInboxPolling,
    toggleSharedSelect,
    deleteSelectedSharedPrompts,
    isShareModalOpen,
    promptToShare,
    allUsersLite,
    myGroups,
    selectedGroupFilter,
    shareTargetUsers,
    selectAllUsers,
    shareSending,
    groupedShareUsers,
    filteredShareUsers,
    openShareModal,
    toggleSelectAllUsers,
    confirmShare,
    resetOnClose,
  };
}
