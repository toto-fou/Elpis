// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/modal.ts — Settings modal: opening (per tab), closing with confirmation, password and cropped profile photo. */
import { schemaReponseAvatar } from "@elpis/contracts";
import { shallowRef } from "vue";
import type { Ref } from "vue";

import { failureMessage } from "../../platform/http/result";
import { t } from "../../platform/i18n";
import type { SettingsDocument } from "./document";
import type { Persistence } from "./persistence";
import { LEGACY_TABS, railEntry } from "./rail";
import type { SettingsContext, SettingsRefs, VueApi } from "./types";
import { log } from "../../platform/log";

const EMPTY_PASSWORD = { old_password: "", new_password: "", confirm_password: "" };

/** Services of other families that the modal drives on open, on close and on tab change. */
interface ModalDeps extends SettingsDocument {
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
    if (!dep.isOwnDocument()) await dep.loadSettingsData();
    const base = JSON.stringify(settings.value);
    persistence.snapshot.value = base;
    dep.cancelMemoryEdit();
    void dep.loadSavedPrompts();
    void dep.loadArchives();
    showSettingsModal.value = true;
    void nextTick(() => settingsDialogEl.value?.focus());
    if (settings.value.enable_model_selector) void ctx.loadAvailableModels?.();
    void loadTab(settingsTab.value);
    const received = await dep.loadSettingsData(base, false);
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
    void persistence.flushPending().then(() => (skipConfirm ? null : dep.loadSettingsData()));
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
