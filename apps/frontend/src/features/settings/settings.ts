// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/settings.ts — composition of the account Settings (`setupSettings`): persistence, appearance, MCP, desktop machines, prompts, archives, help, sandbox, preferences, agents, secrets and dedicated families, over the flat surface read by the root. */
import { reactive } from "vue";

import type { HttpClient } from "../../platform/http/client";
import { createDesktopTargets } from "../desktop/targets";
import { createSecretsApi } from "../secrets/api";
import { createSecretsManager } from "../secrets/manager";
import { createAgents } from "./agents";
import { createHelp } from "./help";
import { createAppearance } from "./appearance";
import { createApprovals } from "./approvals";
import { createBeta } from "./beta";
import { createSettingsDocument } from "./document";
import { createLanguageSettings } from "./language";
import { createArchives } from "./archives";
import { setupGitConnectors } from "./git-connectors";
import { setupLlmConnectors } from "./llm-connectors";
import { setupConnections } from "./connections";
import { createMcp } from "./mcp";
import { setupMemory } from "./memory";
import { createModal } from "./modal";
import { createPersistence } from "./persistence";
import { createPreferences } from "./preferences";
import { t } from "../../platform/i18n";
import { createPrompts } from "./prompts";
import { createSandbox } from "./sandbox";
import type { SettingsContext, SettingsRefs, VueApi } from "./types";
import { setupUsage } from "./usage";

export function setupSettings(vue: VueApi, refs: SettingsRefs, ctx: SettingsContext, http: HttpClient) {
  const { settings, config } = refs;
  const showSettingsModal = vue.ref(false);
  const links = { closeSettings: (_skipReload?: boolean): Promise<void> | void => undefined };

  const persistence = createPersistence(vue, settings, ctx);
  persistence.enableAutosave(showSettingsModal);
  const appearance = createAppearance(vue, settings, ctx, persistence, refs.editorStylesheet);
  const mcp = createMcp(vue, settings, config, ctx, persistence);
  const { clearDesktopTargets, ...desktop } = createDesktopTargets(http, ctx.showToast);
  const { resetOnClose: resetPrompts, ...prompts } = createPrompts(vue, refs, ctx, showSettingsModal, {
    closeSettings: async () => {
      await links.closeSettings();
    },
  });
  const { resetOnClose: resetArchives, ...archives } = createArchives(vue, ctx);
  const help = createHelp(vue, ctx);
  const sandbox = createSandbox(vue, ctx, showSettingsModal);
  const { resetPins, ...preferences } = createPreferences(vue, settings, ctx, persistence);
  const agents = createAgents(vue, settings, ctx, persistence);
  const beta = createBeta(settings);
  const approvals = createApprovals(settings, ctx, persistence);
  const language = createLanguageSettings(vue, settings, persistence);

  const connections = setupConnections(ctx, http);
  // A git account carries a vault secret, and the reverse: each list follows the other's changes.
  const git = setupGitConnectors(ctx, http, () => void secrets.load());
  const llm = setupLlmConnectors(ctx, http);
  const usage = setupUsage(http);
  const secrets = createSecretsManager({
    api: createSecretsApi(http),
    scope: "compte",
    toast: ctx.showToast,
    open: (target) => openSecretManager(target),
    notify: () => {
      window.dispatchEvent(new CustomEvent("secrets:changed"));
      void git.loadGitConnectors();
    },
    confirmAbandon: () =>
      ctx.openConfirm(
        t("settings:secrets.discard.title"),
        t("settings:secrets.discard.message"),
        true,
        t("settings:secrets.discard.confirm"),
      ),
  });
  // Logout or another account: the previous account's list disappears.
  vue.watch(
    () => refs.user.value?.username ?? null,
    () => {
      secrets.clear();
      clearDesktopTargets();
    },
  );
  const memory = setupMemory(
    ctx,
    {
      settings,
      snapshot: persistence.snapshot,
      showSettingsModal,
      closeSettings: () => links.closeSettings(),
    },
    http,
  );

  const accountDocument = createSettingsDocument(refs, ctx, {
    loadAppSkins: appearance.loadAppSkins,
    loadSharedMcpServers: mcp.loadSharedMcpServers,
    resetPins,
  });
  const modal = createModal(vue, refs, ctx, persistence, showSettingsModal, {
    ...accountDocument,
    loadSavedPrompts: prompts.loadSavedPrompts,
    loadPromptTemplates: prompts.loadPromptTemplates,
    loadArchives: archives.loadArchives,
    loadLlmConnectors: llm.loadLlmConnectors,
    loadUsageData: usage.loadUsageData,
    loadUserMemory: memory.loadUserMemory,
    loadSandboxTab: sandbox.loadSandboxTab,
    loadGitConnectors: git.loadGitConnectors,
    loadConnections: connections.loadConnections,
    loadSecrets: secrets.load,
    cnxReset: connections.cnxReset,
    cancelMemoryEdit: memory.cancelMemoryEdit,
    startNewTemplate: () => prompts.startNewTemplate(),
    resets: [
      resetArchives,
      resetPrompts,
      secrets.resetView,
      () => {
        mcp.mcpSearch.value = "";
      },
    ],
    dirtyStates: [memory.memoryDirty, prompts.templateDirty, secrets.hasChanges],
  });
  links.closeSettings = (skipReload) => modal.closeSettings(skipReload);

  /** Connector secret: its tab or section (`tab:section`: Git accounts, AI models), or the MCP manager in place of Settings. */
  function openSecretManager(target: string): void {
    if (target === "mcp") {
      void modal.closeSettings().then(() => {
        if (!showSettingsModal.value) mcp.openMcpManager();
      });
      return;
    }
    const [tab = target, section = ""] = target.split(":");
    modal.settingsTab.value = tab;
    if (section) modal.settingsSections.value[tab] = section;
    if (target === "secrets:git") void git.loadGitConnectors();
    if (target === "ai_models") void llm.loadLlmConnectors();
  }

  return {
    ...llm,
    ...connections,
    ...git,
    ...memory,
    ...usage,
    ...appearance,
    ...mcp,
    ...desktop,
    ...prompts,
    ...archives,
    ...help,
    ...sandbox,
    ...preferences,
    ...agents,
    ...beta,
    ...approvals,
    ...language,
    ...modal,
    loadSettingsData: accountDocument.loadSettingsData,
    showSettingsModal,
    accountSecrets: reactive(secrets),
    loadSecrets: secrets.load,
    passwordSaving: persistence.passwordSaving,
    settingsDirty: persistence.settingsDirty,
  };
}

export type SettingsSurface = ReturnType<typeof setupSettings>;
