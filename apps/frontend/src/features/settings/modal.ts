// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/modal.ts — Settings modal: loading the document with its defaults, opening (per tab), closing with confirmation, password and cropped profile photo. */
import { schemaReponseAvatar } from "@elpis/contracts";
import { shallowRef } from "vue";
import type { Ref } from "vue";
import { z } from "zod";

import { failureMessage } from "../../platform/http/result";
import { t } from "../../platform/i18n";
import { isObject, asObject } from "../../utils/json-read";
import { normalizeMcpServers } from "./mcp";
import { differingKeys } from "./persistence";
import type { Persistence } from "./persistence";
import { LEGACY_TABS, railEntry } from "./rail";
import type { SettingsContext, AppSettings, SettingsRefs, VueApi } from "./types";
import { log } from "../../platform/log";

const settingsMessage = (): string => t("settings:modal.errors.not_reloaded");
/** The settings document is read field by field (defaults applied afterwards): only a body that is not an object fails. */
const schemaDocument = z.record(z.string(), z.unknown());
const EMPTY_PASSWORD = { old_password: "", new_password: "", confirm_password: "" };

/** Services of other families that the modal drives on open, on close and on tab change. */
interface ModalDeps {
  loadAppSkins(): Promise<boolean>;
  loadSharedMcpServers(): Promise<void>;
  resetPins(): void;
  loadSavedPrompts(): Promise<void>;
  loadPromptTemplates(): Promise<void>;
  loadArchives(): Promise<void>;
  loadLlmConnectors(): Promise<void>;
  loadUsageData(): Promise<void>;
  loadUserMemory(): Promise<void>;
  loadSandboxTab(): Promise<void>;
  loadGitConnectors(): Promise<void>;
  loadConnections(): Promise<void>;
  loadSecrets(): Promise<void>;
  cnxReset(): void;
  cancelMemoryEdit(): void;
  startNewTemplate(): Promise<void>;
  stopSandboxPolling(): void;
  resets: readonly (() => void)[];
  /** States that are not saved on their own: closing asks to confirm discarding them. */
  dirtyStates: readonly { readonly value: boolean }[];
}

export function createModal(
  vue: VueApi,
  refs: SettingsRefs,
  ctx: SettingsContext,
  persistence: Persistence,
  showSettingsModal: Ref<boolean>,
  dep: ModalDeps,
) {
  const { nextTick, ref } = vue;
  const { user, settings } = refs;
  const { showToast, http, openConfirm } = ctx;
  const settingsDialogEl: Ref<HTMLElement | null> = ref(null);
  const settingsTab = ref("profile");
  // Last section open in each tab: the modal returns to it (`settings.md`, « Restore the most recently viewed pane »).
  const settingsSections = ref<Record<string, string>>({});
  const showPasswordChange = ref(false);
  const passwordForm = ref({ ...EMPTY_PASSWORD });

  /** Defaults aligned with `api_get_settings`: the displayed value does not depend on whether the GET or the PUT filled the row. */
  function fillDefaults(data: AppSettings): AppSettings {
    const d = data;
    d.enable_editor ??= true;
    d.enable_preview ??= false;
    d.enable_mcp ??= true;
    d.enable_charts ??= false;
    d.auto_open_editor_on_write ??= true;
    d.dark_mode ??= false;
    d.dark_mode_auto ??= false;
    d.hide_thinking ??= false;
    d.web_step_screenshots ??= false;
    d.live_shell_enabled ??= true;
    d.jobs_wake ??= true;
    d.voice_input_enabled ??= false;
    d.voice_reply_enabled ??= false;
    d.voice_reply_tools_enabled ??= false;
    d.memory_enabled ??= false;
    d.image_enabled ??= true;
    d.image_tool_enabled ??= true;
    d.routine_tool_enabled ??= true;
    if (!isObject(d.image_prefs)) d.image_prefs = { ratio: "1:1", side: 1024, n: 1, enhance: false };
    d.agents_enabled ??= false;
    d.compression_enabled ??= false;
    d.compression_threshold_pct ??= 0;
    d.compression_threshold_tokens ??= 0;
    d.compression_max_rounds ??= 0;
    if (!Array.isArray(d.custom_agents)) d.custom_agents = [];
    if (!Array.isArray(d.shared_mcp_visible)) d.shared_mcp_visible = [];
    d.skin ??= "";
    d.skin_palette ??= "";
    d.welcome_mascot ??= "";
    d.editor_font_size ??= 14;
    d.editor_font_family ??= "JetBrains Mono";
    d.editor_tab_size ??= 4;
    d.editor_insert_spaces ??= true;
    d.editor_word_wrap ??= "off";
    d.editor_minimap ??= false;
    d.editor_line_numbers ??= true;
    d.editor_edit_highlight ??= true;
    d.editor_auto_save ??= "off";
    d.editor_persist_tabs ??= true;
    d.editor_follow_active ??= false;
    d.editor_ratio ??= 50;
    d.chat_width ??= 60;
    d.assistant_name ??= "Assistant";
    d.ui_lang ??= "";
    delete d.assistant_icon;
    delete d.assistant_avatar;
    d.mcp_servers = normalizeMcpServers(d.mcp_servers);
    return d;
  }

  // Account whose document is in memory: after an account switch, the window waits for its own.
  let accountDocument: string | null = null;

  /** Reads the document again; a key changed since `base` (typed during the read) keeps its displayed value. Returns the document received, or null. */
  async function loadSettingsData(
    base = JSON.stringify(settings.value),
    models = true,
  ): Promise<string | null> {
    void dep.loadAppSkins();
    const account = user.value?.username ?? null;
    try {
      const r = await ctx.http.request("/api/settings", {}, { schema: schemaDocument });
      if (r.type !== "ok") {
        // A network cut at startup is already reported elsewhere: no extra message.
        const message = r.type === "network" ? null : failureMessage(r, settingsMessage());
        if (message !== null) ctx.showToast(message, "error");
        return null;
      }
      const received = fillDefaults(r.value as AppSettings);
      accountDocument = account;
      const snapshot = JSON.stringify(received);
      const shown = settings.value as Record<string, unknown>;
      for (const k of differingKeys(asObject(JSON.parse(base)), shown)) {
        if (shown[k] === undefined) delete received[k];
        else received[k] = shown[k];
      }
      if (JSON.stringify(received) !== JSON.stringify(shown)) {
        dep.resetPins();
        settings.value = received;
      }
      // Model selector shown or not: the first send needs the model and its settings (then: system events and polling).
      if (models) void ctx.loadAvailableModels?.();
      if (!window.__ADMIN_ONLY_MODE__) void dep.loadSharedMcpServers();
      return snapshot;
    } catch (err) {
      log.warn("[settings] settings load failed", err);
      ctx.showToast(settingsMessage(), "error");
      return null;
    }
  }

  const tabLoaders: Record<string, () => unknown> = {
    ai_models: () => dep.loadLlmConnectors(),
    usage: () => dep.loadUsageData(),
    memory: () => dep.loadUserMemory(),
    prompts: () => Promise.all([dep.loadSavedPrompts(), dep.loadPromptTemplates()]),
    archives: () => dep.loadArchives(),
    sandbox: () => dep.loadSandboxTab(),
    secrets: () => Promise.all([dep.loadSecrets(), dep.loadConnections(), dep.loadGitConnectors()]),
    skills: () => ctx.openSkillsTab?.(),
  };

  /** Reloads a tab's data (opening, choice in the rail; a legacy id counts as its own); a failure leaves it with its previous data. */
  async function loadTab(id: string): Promise<void> {
    try {
      await tabLoaders[LEGACY_TABS[id]?.tab ?? id]?.();
    } catch (err) {
      log.warn("[settings] tab data failed for " + id, err);
    }
  }

  /** Shows the window at once with the document in memory; document, models and tab reload in parallel; the snapshot follows the document received. */
  async function openSettings(): Promise<void> {
    if (showSettingsModal.value) return loadTab(settingsTab.value);
    if (accountDocument !== (user.value?.username ?? null)) await loadSettingsData();
    const base = JSON.stringify(settings.value);
    persistence.snapshot.value = base;
    dep.cancelMemoryEdit();
    void dep.loadSavedPrompts();
    void dep.loadArchives();
    showSettingsModal.value = true;
    void nextTick(() => settingsDialogEl.value?.focus());
    if (settings.value.enable_model_selector) void ctx.loadAvailableModels?.();
    void loadTab(settingsTab.value);
    const received = await loadSettingsData(base, false);
    if (received === null || !showSettingsModal.value) return;
    persistence.snapshot.value = received;
    if (persistence.settingsDirty.value) void persistence.flushPending();
  }

  /** Opens on a given tab; « tab:view » targets a section (« appearance:mascotte ») or a sub-view (« prompts:templates »). */
  async function openSettingsTab(tab?: string): Promise<void> {
    // The former Agents tab became a page: the modal closes (or does not open) and the page opens.
    if (tab === "agents") {
      if (showSettingsModal.value) await closeSettings();
      if (!showSettingsModal.value) await ctx.openAgentsPage?.();
      return;
    }
    if (!tab) return openSettings();
    const [raw = tab, rawSub = ""] = tab.indexOf(":") > 0 ? tab.split(":") : [tab];
    const legacy = LEGACY_TABS[raw];
    const target = legacy?.tab ?? raw;
    const sub = rawSub || legacy?.section || "";
    settingsTab.value = target;
    if (sub && railEntry(target)?.sections?.some((x) => x.id === sub)) settingsSections.value[target] = sub;
    const opening = openSettings();
    if (target === "prompts" && sub === "templates") void dep.startNewTemplate();
    await opening;
  }

  /** Closes at once; the pending write goes out behind, then the document is reloaded; only a strict `true` skips confirmation and reload. */
  async function closeSettings(skipReload?: unknown): Promise<void> {
    const skipConfirm = skipReload === true;
    if (!skipConfirm && dep.dirtyStates.some((e) => e.value)) {
      const ok = await openConfirm(
        t("settings:modal.discard.title"),
        t("settings:modal.discard.message"),
        true,
        t("settings:modal.discard.confirm"),
      );
      if (!ok) return;
    }
    showSettingsModal.value = false;
    dep.stopSandboxPolling();
    showPasswordChange.value = false;
    passwordForm.value = { ...EMPTY_PASSWORD };
    dep.resets.forEach((f) => f());
    dep.cancelMemoryEdit();
    try {
      dep.cnxReset();
    } catch (err) {
      log.warn("[settings] connections reset failed", err);
    }
    void persistence.flushPending().then(() => (skipConfirm ? null : loadSettingsData()));
  }

  async function changeMyPassword(): Promise<void> {
    if (persistence.passwordSaving.value) return;
    const f = passwordForm.value;
    if (!f.old_password || !f.new_password) return;
    if (f.new_password !== f.confirm_password) {
      showToast(t("settings:modal.errors.password_mismatch"), "error");
      return;
    }
    persistence.passwordSaving.value = true;
    try {
      const r = await http.request(
        "/api/users/change-password",
        { method: "POST" },
        { json: { old_password: f.old_password, new_password: f.new_password } },
      );
      if (r.type === "ok") {
        showToast(t("settings:modal.password_updated"));
        passwordForm.value = { ...EMPTY_PASSWORD };
        showPasswordChange.value = false;
      } else {
        const message = failureMessage(r, t("settings:modal.errors.password_failed"), { detail: true });
        if (message !== null) showToast(message, "error");
      }
    } finally {
      persistence.passwordSaving.value = false;
    }
  }

  const pickedFile = (event: Event): File | null =>
    (event.target instanceof HTMLInputElement ? event.target.files?.[0] : undefined) ?? null;

  const avatarToCrop: Ref<File | null> = shallowRef(null);

  /** The chosen file opens the crop window; the input is cleared so the same file can be picked again. */
  function uploadAvatar(event: Event): void {
    const file = pickedFile(event);
    if (event.target instanceof HTMLInputElement) event.target.value = "";
    if (file) avatarToCrop.value = file;
  }
  function cancelAvatarCrop(): void {
    avatarToCrop.value = null;
  }
  function avatarCropError(message: string): void {
    avatarToCrop.value = null;
    showToast(message, "error");
  }
  /** Sends the cropped image (square, resized by the browser) to the profile photo route. */
  async function saveAvatar(file: File): Promise<void> {
    avatarToCrop.value = null;
    const formData = new FormData();
    formData.append("file", file, file.name);
    const r = await http.request(
      "/api/settings/avatar",
      { method: "POST", body: formData },
      { schema: schemaReponseAvatar },
    );
    if (r.type === "ok") {
      if (user.value) user.value.avatar = r.value.avatar;
      return;
    }
    const message = failureMessage(r, t("settings:modal.errors.avatar_failed"), {
      detail: true,
    });
    if (message !== null) showToast(message, "error");
  }
  async function removeAvatar(): Promise<void> {
    const ok = await openConfirm(t("settings:modal.avatar_delete"), "", true);
    if (!ok) return;
    const r = await http.request("/api/settings/avatar", { method: "DELETE" });
    if (r.type === "ok") {
      if (user.value) user.value.avatar = "";
      return;
    }
    const message = failureMessage(r, t("settings:modal.errors.avatar_delete_failed"));
    if (message !== null) showToast(message, "error");
  }
  return {
    settingsDialogEl,
    settingsTab,
    settingsSections,
    showPasswordChange,
    passwordForm,
    loadSettingsData,
    openSettings,
    openSettingsTab,
    loadTab,
    closeSettings,
    changeMyPassword,
    uploadAvatar,
    removeAvatar,
    avatarToCrop,
    cancelAvatarCrop,
    avatarCropError,
    saveAvatar,
  };
}
