// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/reglages.test.ts — surface plate de `setupSettings` : toutes les clés de l'ancien `setupSettings`, document complété de ses défauts, enregistrement ciblé et instantané. */
import { nextTick, ref } from "vue";
import * as Vue from "vue";
import { describe, expect, it } from "vitest";

import { SessionManager } from "../../src/features/auth/session";
import { setupSettings } from "../../src/features/settings/settings";
import type { SettingsContext, SettingsRefs, AppSettings } from "../../src/features/settings/types";
import { HttpClient } from "../../src/platform/http/client";
import { json } from "../aides";

const CLES_ANCIENNE_SURFACE = [
  "persistAgentsEnabled",
  "persistLiveShell",
  "persistCompressionEnabled",
  "persistVoiceInput",
  "persistVoiceReply",
  "persistVoiceReplyTools",
  "voiceMicSupported",
  "voiceReadSupported",
  "voiceCompatInfo",
  "compactionUnit",
  "compactionPct",
  "compactionTokensLabel",
  "compactionThresholdHint",
  "setCompactionUnit",
  "setCompactionPct",
  "setCompactionTokens",
  "persistCompactionThreshold",
  "compactionRoundsMode",
  "compactionRoundsHint",
  "setCompactionRoundsMode",
  "setCompactionRounds",
  "persistCompactionMaxRounds",
  "agentForm",
  "agentFormError",
  "startCreateAgent",
  "startEditAgent",
  "cancelAgentForm",
  "leaveAgentForm",
  "toggleAgentCat",
  "toggleAgentMcp",
  "saveAgentForm",
  "deleteCustomAgent",
  "CUSTOM_ITERS_MAX",
  "CUSTOM_AGENTS_MAX",
  "agentTemplates",
  "loadAgentTemplates",
  "agentBank",
  "agentCustomCount",
  "restoreTemplatePrompt",
  "agentFormPromptDiffers",
  "duplicateAgent",
  "toggleAgentEnabled",
  "resetAgentToTemplate",
  "insertAgentTemplate",
  "showSettingsModal",
  "showMcpManagerModal",
  "settingsTab",
  "savedPromptsList",
  "archivesList",
  "mcpSearch",
  "promptSearch",
  "promptSort",
  "promptOpen",
  "visiblePrompts",
  "togglePrompt",
  "promptDate",
  "promptDateFull",
  "promptExcerpt",
  "copyPrompt",
  "archiveSelectMode",
  "archiveSelected",
  "unarchiveSelectedArchives",
  "showPasswordChange",
  "passwordForm",
  "APP_SKINS",
  "loadAppSkins",
  "currentSkin",
  "brandName",
  "appDark",
  "themeMode",
  "applyThemeMode",
  "setThemeMode",
  "toggleThemeMode",
  "setAppSkin",
  "showSharedPrompts",
  "sharedPromptsList",
  "inboxCount",
  "sharedSelectMode",
  "sharedSelected",
  "isShareModalOpen",
  "promptToShare",
  "shareSending",
  "allUsersLite",
  "myGroups",
  "selectedGroupFilter",
  "filteredShareUsers",
  "groupedShareUsers",
  "shareTargetUsers",
  "selectAllUsers",
  "showHelpModal",
  "readmeContent",
  "isLoadingReadme",
  "helpSection",
  "pinnedServers",
  "agentMcpChoices",
  "sharedMcpServers",
  "loadSharedMcpServers",
  "isSharedVisible",
  "mcpAddPair",
  "mcpRemovePair",
  "loadSettingsData",
  "openSettings",
  "openSettingsTab",
  "closeSettings",
  "changeMyPassword",
  "settingsDirty",
  "passwordSaving",
  "settingsDialogEl",
  "closeMcpManager",
  "openMcpManager",
  "mcpSel",
  "mcpForm",
  "mcpDirty",
  "mcpGuard",
  "mcpConfirming",
  "mcpErrors",
  "mcpError",
  "mcpBusy",
  "mcpFlash",
  "mcpTests",
  "mcpPersonalList",
  "mcpSharedList",
  "mcpIsPinned",
  "mcpTogglePanel",
  "mcpSelect",
  "mcpNew",
  "mcpApplyTemplate",
  "mcpSetType",
  "mcpSetScope",
  "mcpClearError",
  "mcpSave",
  "mcpRunTest",
  "mcpRequestDelete",
  "mcpCancelDelete",
  "mcpDelete",
  "mcpDiscard",
  "mcpGuardSave",
  "activateExternalServer",
  "uploadAvatar",
  "removeAvatar",
  "loadSavedPrompts",
  "saveThisPrompt",
  "deleteSavedPrompt",
  "usePrompt",
  "promptsView",
  "templatesList",
  "templateSearch",
  "templateOpen",
  "templateForm",
  "templateSaving",
  "templateFormError",
  "templateDirty",
  "templateFormKey",
  "templateExamples",
  "visibleTemplates",
  "useTemplateExample",
  "testTemplate",
  "toggleTemplate",
  "loadPromptTemplates",
  "startNewTemplate",
  "editTemplate",
  "templateFromPrompt",
  "templateTitleBlur",
  "cancelTemplateEdit",
  "saveTemplate",
  "deleteTemplate",
  "insertTemplate",
  "loadSharedPrompts",
  "useSharedPrompt",
  "deleteSharedPrompt",
  "clearAllSharedPrompts",
  "refreshInboxCount",
  "openShareModal",
  "toggleSelectAllUsers",
  "confirmShare",
  "loadArchives",
  "restoreArchive",
  "deleteArchive",
  "openHelp",
  "clearSandbox",
  "clearAllChats",
  "toggleArchiveSelect",
  "deleteSelectedArchives",
  "toggleSharedSelect",
  "deleteSelectedSharedPrompts",
  "startInboxPolling",
  "stopInboxPolling",
  "sandboxState",
  "sandboxBusy",
  "sandboxStatus",
  "sandboxDot",
  "sandboxSpace",
  "sandboxSnapshots",
  "sandboxSnapshotsMax",
  "transitionState",
  "activeNetProfile",
  "activeNetAccess",
  "netMenuOpen",
  "toggleNetMenu",
  "pickNetProfile",
  "onNetMenuKeydown",
  "closeNetMenu",
  "netProfileMode",
  "onChangeProfile",
  "loadSandboxState",
  "loadSandboxTab",
  "loadSpaceAndSnapshots",
  "deleteSandboxSnapshot",
  "changeSandboxMode",
  "restartSandboxContainer",
] as const;

function monter(route: (url: string, init?: RequestInit) => Response) {
  const appels: { url: string; methode: string; corps: string; brut?: unknown }[] = [];
  const fetchFaux = (url: string, init?: RequestInit): Promise<Response> => {
    appels.push({
      url,
      methode: init?.method ?? "GET",
      corps: typeof init?.body === "string" ? init.body : "",
      brut: init?.body,
    });
    return Promise.resolve(route(url, init));
  };
  const toasts: string[] = [];
  const settings = ref<AppSettings>({});
  const refs: SettingsRefs = {
    user: ref({ username: "alice" }),
    settings,
    config: ref({ active_mcp_ids: [] }),
    inputMessage: ref(""),
    inputRef: ref(null),
  };
  const http = new HttpClient(new SessionManager(), fetchFaux);
  const ctx: SettingsContext = {
    showToast: (m) => toasts.push(m),
    http,
    openConfirm: () => Promise.resolve(true),
    openPrompt: () => Promise.resolve(null),
  };
  const R = setupSettings(Vue, refs, ctx, http);
  return { R, appels, toasts, settings, user: refs.user };
}

/** Champ fichier portant `fichier`, comme le `<input type="file">` de Paramètres › Profil. */
function champFichier(fichier: File): Event {
  const champ = document.createElement("input");
  champ.type = "file";
  Object.defineProperty(champ, "files", { value: [fichier] });
  return { target: champ } as unknown as Event;
}

describe("setupSettings", () => {
  it("expose toutes les clés de l'ancienne surface de setupSettings", () => {
    const { R } = monter(() => json({}));
    const absentes = CLES_ANCIENNE_SURFACE.filter((k) => !(k in R));
    expect(absentes).toEqual([]);
  });

  it("desktop machines: on the surface, forgotten when the account changes", async () => {
    const { R, user } = monter((url) =>
      url === "/api/desktop/targets"
        ? json({ targets: [{ name: "vm1", os: "linux", default: true }], count: 1 })
        : json({ target: "vm1" }),
    );
    await R.ensureDesktopTargets();
    expect([R.desktopTargets.value.length, R.desktopActiveTarget.value]).toEqual([1, "vm1"]);
    user.value = { username: "bob" };
    await nextTick();
    expect([R.desktopTargets.value.length, R.desktopActiveTarget.value]).toEqual([0, ""]);
  });

  it("complète les défauts au chargement et leur applique le défaut serveur", async () => {
    const { R, settings } = monter((url) =>
      url === "/api/settings" ? json({ assistant_name: "Zoe" }) : json({}),
    );
    await R.loadSettingsData();
    expect(settings.value).toMatchObject({
      assistant_name: "Zoe",
      enable_mcp: true,
      voice_input_enabled: false,
      editor_font_size: 14,
      welcome_mascot: "",
      mcp_servers: [],
      custom_agents: [],
    });
  });

  it("réveil par les tâches de fond : actif par défaut, l'interrupteur n'envoie que jobs_wake", async () => {
    const { R, appels, settings } = monter((url) =>
      url === "/api/settings" ? json({}) : json({ ok: true }),
    );
    await R.loadSettingsData();
    expect(settings.value.jobs_wake).toBe(true);
    settings.value.jobs_wake = false;
    await R.persistJobsWake();
    const put = appels.filter((a) => a.methode === "PUT").at(-1);
    expect(JSON.parse(put?.corps ?? "{}")).toEqual({ jobs_wake: false });
  });

  it("une écriture ciblée n'envoie que ses clés, met l'instantané à jour et rejoue le retour arrière en cas d'échec", async () => {
    let refuser = false;
    const { R, appels, settings, toasts } = monter((url, init) => {
      if (url === "/api/settings" && init?.method === "PUT")
        return refuser ? json({ detail: "non" }, 500) : json({ ok: true });
      if (url === "/api/settings") return json({ skin: "elpis" });
      return json({});
    });
    await R.loadSettingsData();
    await R.openSettings();
    expect(R.settingsDirty.value).toBe(false);
    expect(await R.setAppSkin("inconnu")).toBe(false);
    refuser = true;
    expect(await R.setThemeMode("dark")).toBe(false);
    expect(settings.value.dark_mode).toBe(false);
    expect(toasts.at(-1)).toContain("demandez à votre administrateur");
    refuser = false;
    expect(await R.setThemeMode("dark")).toBe(true);
    const put = appels.filter((a) => a.methode === "PUT").at(-1);
    expect(JSON.parse(put?.corps ?? "{}")).toEqual({ dark_mode: true, dark_mode_auto: false });
    await nextTick();
    expect(R.settingsDirty.value).toBe(false);
  });

  it("après « Ajouter » un serveur MCP perso, la liste relue du core remplace les secrets saisis", async () => {
    let stockes: Record<string, unknown>[] = [];
    let relectureKo = false;
    const { R, appels, settings } = monter((url, init) => {
      if (url !== "/api/settings") return json({});
      if (init?.method === "PUT") {
        const corps = JSON.parse(String(init.body)) as { mcp_servers?: Record<string, unknown>[] };
        if (corps.mcp_servers) stockes = corps.mcp_servers;
        return json({ ok: true });
      }
      if (relectureKo) return json({ detail: "non" }, 500);
      return json({
        mcp_servers: stockes.map(({ auth_secret, headers, ...s }) => ({
          ...s,
          has_auth: !!auth_secret,
          headers: ((headers ?? []) as { name: string; value: string }[]).map((h) => ({
            name: h.name,
            value: "",
            has_value: !!h.value,
          })),
        })),
      });
    });
    await R.loadSettingsData();
    await R.openSettings();
    const saisir = (nom: string): void => {
      R.mcpNew();
      Object.assign(R.mcpForm.value ?? {}, {
        name: nom,
        type: "http",
        url: "http://lan:4445/mcp",
        auth_mode: "bearer",
        auth_secret: "LE-BEARER",
        headers: [{ name: "X-Api-Key", value: "LA-CLE-API", has_value: false }],
      });
    };
    saisir("Wiki");
    expect(await R.mcpSave()).toBe(true);
    const put = appels.filter((a) => a.methode === "PUT").at(-1);
    expect(put?.corps).toContain("LE-BEARER");
    expect(put?.corps).toContain("LA-CLE-API");
    expect(JSON.stringify(settings.value)).not.toMatch(/LE-BEARER|LA-CLE-API/);
    await nextTick();
    expect(R.settingsDirty.value).toBe(false);
    const id = settings.value.mcp_servers?.[0]?.id ?? "";
    expect(R.mcpSel.value).toBe("p:" + id);
    expect(R.mcpForm.value).toMatchObject({ scope: "perso", id, has_auth: true, auth_secret: "" });
    expect(R.mcpForm.value?.headers).toEqual([{ name: "X-Api-Key", value: "", has_value: true }]);
    expect(R.mcpDirty.value).toBe(false);
    relectureKo = true;
    saisir("Wiki 2");
    await R.mcpSave();
    expect(settings.value.mcp_servers).toHaveLength(2);
    expect(JSON.stringify(settings.value)).not.toMatch(/LE-BEARER|LA-CLE-API/);
    expect(settings.value.mcp_servers?.[1]).toMatchObject({ has_auth: true });
    await nextTick();
    expect(R.settingsDirty.value).toBe(false);
  });

  it("photo de profil : le choix ouvre le recadrage sans rien envoyer ; l'image validée part seule à la route existante", async () => {
    const { R, appels, toasts } = monter((url) =>
      url === "/api/settings/avatar" ? json({ ok: true, avatar: "1_5.png" }) : json({}),
    );
    const brute = new File([new Uint8Array(64)], "photo.jpg", { type: "image/jpeg" });
    R.uploadAvatar(champFichier(brute));
    expect(R.avatarToCrop.value).toBe(brute);
    expect(appels.filter((a) => a.url === "/api/settings/avatar")).toEqual([]);
    R.cancelAvatarCrop();
    expect(R.avatarToCrop.value).toBeNull();
    R.uploadAvatar(champFichier(brute));
    const recadree = new File([new Uint8Array(16)], "avatar.webp", { type: "image/webp" });
    await R.saveAvatar(recadree);
    expect(R.avatarToCrop.value).toBeNull();
    const envoi = appels.find((a) => a.url === "/api/settings/avatar");
    expect(envoi?.methode).toBe("POST");
    const part = envoi?.brut instanceof FormData ? envoi.brut.get("file") : null;
    expect(part instanceof File && [part.name, part.size, part.type]).toEqual([
      "avatar.webp",
      16,
      "image/webp",
    ]);
    expect(toasts).toEqual([]);
    R.uploadAvatar(champFichier(brute));
    R.avatarCropError("Image illisible.");
    expect([R.avatarToCrop.value, toasts]).toEqual([null, ["Image illisible."]]);
  });

  it("avatar de l'assistant : plus de choix d'icône ni d'image, valeurs héritées du serveur ignorées", async () => {
    const { R, settings } = monter((url) =>
      url === "/api/settings"
        ? json({ assistant_name: "Iris", assistant_icon: "ph-cat", assistant_avatar: "bot_1_2.png" })
        : json({}),
    );
    expect("uploadAssistantAvatar" in R || "removeAssistantAvatar" in R).toBe(false);
    await R.loadSettingsData();
    expect(settings.value.assistant_name).toBe("Iris");
    expect(settings.value).not.toHaveProperty("assistant_icon");
    expect(settings.value).not.toHaveProperty("assistant_avatar");
  });
});
