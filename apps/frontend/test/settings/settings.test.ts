// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/settings.test.ts — flat surface of `setupSettings`: every key of the former one, document completed with defaults, targeted save and snapshot. */
import { nextTick, ref } from "vue";
import * as Vue from "vue";
import { describe, expect, it } from "vitest";

import { SessionManager } from "../../src/features/auth/session";
import { setupSettings } from "../../src/features/settings/settings";
import type { SettingsContext, SettingsRefs, AppSettings } from "../../src/features/settings/types";
import { HttpClient } from "../../src/platform/http/client";
import { json } from "../aides";

const FORMER_SURFACE_KEYS = [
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
  "mcpSetUrl",
  "mcpSetName",
  "mcpPlaceholderLeft",
  "mcpInactive",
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

function mount(route: (url: string, init?: RequestInit) => Response) {
  const calls: { url: string; method: string; body: string; raw?: unknown }[] = [];
  const fakeFetch = (url: string, init?: RequestInit): Promise<Response> => {
    calls.push({
      url,
      method: init?.method ?? "GET",
      body: typeof init?.body === "string" ? init.body : "",
      raw: init?.body,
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
  const http = new HttpClient(new SessionManager(), fakeFetch);
  const ctx: SettingsContext = {
    showToast: (m) => toasts.push(m),
    http,
    openConfirm: () => Promise.resolve(true),
    openPrompt: () => Promise.resolve(null),
  };
  const R = setupSettings(Vue, refs, ctx, http);
  return { R, calls, toasts, settings, user: refs.user };
}

/** File input holding `file`, like the `<input type="file">` of Settings › Profile. */
function fileInput(file: File): Event {
  const input = document.createElement("input");
  input.type = "file";
  Object.defineProperty(input, "files", { value: [file] });
  return { target: input } as unknown as Event;
}

describe("setupSettings", () => {
  it("exposes every key of the former setupSettings surface", () => {
    const { R } = mount(() => json({}));
    const missing = FORMER_SURFACE_KEYS.filter((k) => !(k in R));
    expect(missing).toEqual([]);
  });

  it("desktop machines: on the surface, forgotten when the account changes", async () => {
    const { R, user } = mount((url) =>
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

  it("completes the defaults on load and applies the server default", async () => {
    const { R, settings } = mount((url) =>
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

  it("wake by background jobs: on by default, the switch sends only jobs_wake", async () => {
    const { R, calls, settings } = mount((url) => (url === "/api/settings" ? json({}) : json({ ok: true })));
    await R.loadSettingsData();
    expect(settings.value.jobs_wake).toBe(true);
    settings.value.jobs_wake = false;
    await R.persistJobsWake();
    const put = calls.filter((a) => a.method === "PUT").at(-1);
    expect(JSON.parse(put?.body ?? "{}")).toEqual({ jobs_wake: false });
  });

  it("a targeted write sends only its keys, updates the snapshot and rolls back on failure", async () => {
    let refuse = false;
    const { R, calls, settings, toasts } = mount((url, init) => {
      if (url === "/api/settings" && init?.method === "PUT")
        return refuse ? json({ detail: "no" }, 500) : json({ ok: true });
      if (url === "/api/settings") return json({ skin: "elpis" });
      return json({});
    });
    await R.loadSettingsData();
    await R.openSettings();
    expect(R.settingsDirty.value).toBe(false);
    expect(await R.setAppSkin("unknown")).toBe(false);
    refuse = true;
    expect(await R.setThemeMode("dark")).toBe(false);
    expect(settings.value.dark_mode).toBe(false);
    expect(toasts.at(-1)).toContain("demandez à votre administrateur");
    refuse = false;
    expect(await R.setThemeMode("dark")).toBe(true);
    const put = calls.filter((a) => a.method === "PUT").at(-1);
    expect(JSON.parse(put?.body ?? "{}")).toEqual({ dark_mode: true, dark_mode_auto: false });
    await nextTick();
    expect(R.settingsDirty.value).toBe(false);
  });

  it("after adding a personal MCP server, the list reread from the core replaces the typed secrets", async () => {
    let stored: Record<string, unknown>[] = [];
    let rereadDown = false;
    const { R, calls, settings } = mount((url, init) => {
      if (url !== "/api/settings") return json({});
      if (init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as { mcp_servers?: Record<string, unknown>[] };
        if (body.mcp_servers) stored = body.mcp_servers;
        return json({ ok: true });
      }
      if (rereadDown) return json({ detail: "no" }, 500);
      return json({
        mcp_servers: stored.map(({ auth_secret, headers, ...s }) => ({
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
    const fill = (name: string): void => {
      R.mcpNew();
      Object.assign(R.mcpForm.value ?? {}, {
        name: name,
        type: "http",
        url: "http://lan:4445/mcp",
        auth_mode: "bearer",
        auth_secret: "THE-BEARER",
        headers: [{ name: "X-Api-Key", value: "THE-API-KEY", has_value: false }],
      });
    };
    fill("Wiki");
    expect(await R.mcpSave()).toBe(true);
    const put = calls.filter((a) => a.method === "PUT").at(-1);
    expect(put?.body).toContain("THE-BEARER");
    expect(put?.body).toContain("THE-API-KEY");
    expect(JSON.stringify(settings.value)).not.toMatch(/THE-BEARER|THE-API-KEY/);
    await nextTick();
    expect(R.settingsDirty.value).toBe(false);
    const id = settings.value.mcp_servers?.[0]?.id ?? "";
    expect(R.mcpSel.value).toBe("p:" + id);
    expect(R.mcpForm.value).toMatchObject({ scope: "personal", id, has_auth: true, auth_secret: "" });
    expect(R.mcpForm.value?.headers).toEqual([{ name: "X-Api-Key", value: "", has_value: true }]);
    expect(R.mcpDirty.value).toBe(false);
    rereadDown = true;
    fill("Wiki 2");
    await R.mcpSave();
    expect(settings.value.mcp_servers).toHaveLength(2);
    expect(JSON.stringify(settings.value)).not.toMatch(/THE-BEARER|THE-API-KEY/);
    expect(settings.value.mcp_servers?.[1]).toMatchObject({ has_auth: true });
    await nextTick();
    expect(R.settingsDirty.value).toBe(false);
  });

  it("profile picture: picking opens the cropper without sending; the validated image alone goes to the existing route", async () => {
    const { R, calls, toasts } = mount((url) =>
      url === "/api/settings/avatar" ? json({ ok: true, avatar: "1_5.png" }) : json({}),
    );
    const original = new File([new Uint8Array(64)], "photo.jpg", { type: "image/jpeg" });
    R.uploadAvatar(fileInput(original));
    expect(R.avatarToCrop.value).toBe(original);
    expect(calls.filter((a) => a.url === "/api/settings/avatar")).toEqual([]);
    R.cancelAvatarCrop();
    expect(R.avatarToCrop.value).toBeNull();
    R.uploadAvatar(fileInput(original));
    const cropped = new File([new Uint8Array(16)], "avatar.webp", { type: "image/webp" });
    await R.saveAvatar(cropped);
    expect(R.avatarToCrop.value).toBeNull();
    const upload = calls.find((a) => a.url === "/api/settings/avatar");
    expect(upload?.method).toBe("POST");
    const part = upload?.raw instanceof FormData ? upload.raw.get("file") : null;
    expect(part instanceof File && [part.name, part.size, part.type]).toEqual([
      "avatar.webp",
      16,
      "image/webp",
    ]);
    expect(toasts).toEqual([]);
    R.uploadAvatar(fileInput(original));
    R.avatarCropError("Unreadable image.");
    expect([R.avatarToCrop.value, toasts]).toEqual([null, ["Unreadable image."]]);
  });

  it("assistant avatar: no more icon or image choice, legacy server values ignored", async () => {
    const { R, settings } = mount((url) =>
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
