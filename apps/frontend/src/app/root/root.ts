// SPDX-License-Identifier: MIT
/** apps/frontend/src/app/root/root.ts — page root (chat or console): shared state, session and HTTP, module mounting, links between modules, life cycle; returns the object the injected domains read. */
import type { UserSettings } from "@elpis/contracts";
import * as Vue from "vue";
import { computed, nextTick, onMounted, onUnmounted, proxyRefs, ref, watch } from "vue";
import type { Ref } from "vue";

import { setupAdmin } from "../../features/admin/console";
import { setupAdminRuns } from "../../features/admin/runs";
import { trackConsoleLoading } from "../../features/admin/page-loaders";
import { setupAdminSkins } from "../../features/admin/skins";
import { setupAuth } from "../../features/auth/auth";
import { SessionManager } from "../../features/auth/session";
import { setupChat } from "../../features/chat/core/chat";
import { t } from "../../platform/i18n";
import { PRODUCT_VERSION } from "../../platform/version";
import { ELPIS_LOGO } from "../../features/common/logo";
import type { AgentsSlash } from "../../features/chat/composer/slash";
import { openingChat, forgetPreload, preload } from "../../features/chat/history/opening";
import type { ChatContext, ChatMessageData, ChatRootRefs } from "../../features/chat/core/types";
import { purifier } from "../../features/chat/render/instance";
import { createSandboxImport } from "../../features/editor/sandbox-import";
import { createImagesApi } from "../../features/images/api";
import { createImages } from "../../features/images/images";
import { createSecretsApi } from "../../features/secrets/api";
import { helpKey } from "../../features/settings/help";
import { setupSampling } from "../../features/settings/sampling";
import { skinSettings } from "../../features/settings/skin";
import { setupSettings } from "../../features/settings/settings";
import { createVoice } from "../../features/voice/voice";
import { HttpClient } from "../../platform/http/client";
import { log } from "../../platform/log";
import { attachSessionDisplay } from "../../features/auth/session-guard";
import { createHttpLegacy } from "../../platform/http/legacy";
import type { HttpLegacy } from "../../platform/http/legacy";
import { storedMotionChoice } from "../../platform/motion";
import { createAnnouncer, createModal, createContextMenu, createToasts } from "./chrome";
import type { ContextMenuItem } from "./chrome";
import { createKeyboard } from "./keyboard";
import { createOutsideClick } from "./outside-click";
import { createChatScroll } from "./scroll";
import { createNotifications } from "./notifications";
import { EVT_OPEN_AGENT, EVT_OPEN_ROUTINE } from "../../features/chat/tools/result-actions";
import { draftWithCorrection, SKIN_CORRECTION_EVENT } from "../../features/settings/personal-skins";
import { isConsolePage } from "../page";
import { createTabSession } from "./tab-session";
import type { Modules } from "./types";

/** Icon presets of the home screen (console). */
const APP_ICON_PRESETS = [
  "ph-robot",
  "ph-brain",
  "ph-cpu",
  "ph-magic-wand",
  "ph-sparkle",
  "ph-star",
  "ph-lightning",
  "ph-rocket",
  "ph-planet",
  "ph-alien",
  "ph-ghost",
  "ph-bug",
  "ph-flower",
  "ph-tree",
  "ph-leaf",
  "ph-sun",
  "ph-moon",
  "ph-cloud",
  "ph-fire",
  "ph-snowflake",
  "ph-heart",
  "ph-diamond",
  "ph-crown",
  "ph-trophy",
  "ph-medal",
  "ph-shield",
  "ph-lock",
  "ph-key",
  "ph-eye",
  "ph-compass",
  "ph-map-trifold",
  "ph-globe",
  "ph-anchor",
  "ph-airplane",
  "ph-car",
  "ph-bicycle",
  "ph-train",
  "ph-boat",
  "ph-buildings",
  "ph-house",
  "ph-database",
  "ph-hard-drives",
  "ph-code",
  "ph-terminal",
  "ph-git-branch",
  "ph-chat",
  "ph-chats",
  "ph-envelope",
  "ph-bell",
  "ph-bookmark",
] as const;

/** Signed-in user as the page reads it (session account and server fields). */
interface RootUser {
  id?: number;
  user_id?: unknown;
  username?: string;
  display_name?: string;
  role?: string;
  is_admin?: boolean;
  avatar?: string | null;
  [key: string]: unknown;
}

type RootSettings = Required<
  Pick<UserSettings, "enable_editor" | "enable_preview" | "editor_ratio" | "skin" | "system_prompt">
> & {
  chat_width: number;
  enable_model_selector: boolean;
  assistant_name: string;
  mcp_servers: unknown[];
  sandbox_path_display: string;
  [key: string]: unknown;
};

interface RootConfig {
  active_mcp_ids: unknown[];
  [key: string]: unknown;
}

/** The shared refs passed to each module. */
interface RootRefs {
  user: Ref<RootUser | null>;
  settings: Ref<RootSettings>;
  config: Ref<RootConfig>;
  messages: Ref<ChatMessageData[]>;
  currentChatId: Ref<string | null>;
  inputMessage: Ref<string>;
  inputRef: Ref<HTMLTextAreaElement | null>;
  isStreaming: Ref<boolean>;
  isAdminView: Ref<boolean>;
  isUserScrolling: Ref<boolean>;
  currentView: Ref<string>;
  showSidebar: Ref<boolean>;
  features: Ref<Record<string, boolean>>;
  editorStylesheet: Ref<string>;
}

/** What the factory of an optional module receives. */
interface ModuleContext {
  readonly session: SessionManager;
  readonly http: HttpClient;
  readonly refs: RootRefs;
  readonly ctx: RootCtx;
}

/** Modules only the chat page mounts: the console does not bundle them. */
interface OptionalModules {
  editor?(c: ModuleContext): NonNullable<Modules["editor"]>;
  skills?(c: ModuleContext): NonNullable<Modules["skills"]>;
  routines?(c: ModuleContext): NonNullable<Modules["routines"]>;
  mascot?(c: ModuleContext): NonNullable<Modules["mascot"]>;
  studio?(c: ModuleContext): NonNullable<Modules["studio"]>;
  studioChat?(c: ModuleContext, menu: Modules["studio"]): NonNullable<Modules["studioChat"]>;
  studioAuto?(
    c: ModuleContext,
    menu: Modules["studio"],
    dialogue: Modules["studioChat"],
  ): NonNullable<Modules["studioAuto"]>;
}

type RootCtx = ReturnType<typeof createCtx>;

const EMPTY_MODULES = (): Modules => ({
  auth: null,
  chat: null,
  editor: null,
  admin: null,
  adminSkins: null,
  adminRuns: null,
  settings: null,
  skills: null,
  routines: null,
  studio: null,
  studioChat: null,
  studioAuto: null,
  mascot: null,
});

/** Mounts a module; an exception leaves it absent without stopping the page from starting. */
function mountModule<T>(name: string, factory: (() => T) | undefined): T | null {
  if (!factory) return null;
  try {
    return factory();
  } catch (e) {
    log.error("[app] " + name + " threw, module absent:", e);
    return null;
  }
}

interface CtxLinks {
  readonly m: Modules;
  readonly refs: RootRefs;
  readonly chrome: ReturnType<typeof createToasts> &
    ReturnType<typeof createAnnouncer> &
    ReturnType<typeof createModal>;
  /** Typed REST client: features read it from the context (`ctx.http`). */
  readonly http: HttpClient;
  /** Legacy client (`Response | null`): read by Studio only (frozen zone); no other feature receives it. */
  readonly fetchAuth: HttpLegacy["fetchAuth"];
  readonly handleSessionExpired: () => void;
  readonly state: {
    systemAlert: Ref<string>;
    liveLogs: Ref<unknown[]>;
    appInfo: Ref<Record<string, unknown>>;
    showExportMenu: Ref<boolean>;
    adminAppUrl: Ref<string>;
    mainAppUrl: Ref<string>;
  };
  readonly notifs: () => ReturnType<typeof createNotifications>;
  readonly session: () => ReturnType<typeof createTabSession>;
  readonly showChat: (id: unknown) => void;
  readonly scrollLock: { apply: () => void };
}

// Context handed to the modules: the modules are read at call time (they do not exist yet when it is created).
function createCtx(l: CtxLinks) {
  const { m, refs, chrome, http, fetchAuth, state, handleSessionExpired } = l;
  const leaveFullscreen = (): void => {
    if (m.editor?.editorFullscreen.value) m.editor.exitEditorFullscreen();
  };
  return {
    showToast: chrome.showToast,
    http,
    fetchAuth,
    announce: chrome.announce,
    openConfirm: chrome.openConfirm,
    openPrompt: chrome.openPrompt,
    openChoice: chrome.openChoice,
    openTypedConfirm: chrome.openTypedConfirm,
    nextTick,
    /** Text inserted after the composer draft, cursor at the end (leaves the editor's fullscreen). */
    insertIntoChat(text: string): void {
      if (!text) return;
      refs.currentView.value = "chat";
      leaveFullscreen();
      const cur = refs.inputMessage.value || "";
      refs.inputMessage.value = cur ? cur.replace(/\s+$/, "") + "\n\n" + text : text;
      void nextTick(() => {
        const el = refs.inputRef.value;
        if (el) {
          try {
            el.focus();
            el.setSelectionRange(el.value.length, el.value.length);
          } catch (err) {
            log.debug("[app] input not focusable", err);
          }
        }
        m.chat?.autoResize();
      });
    },
    /** Sandbox file attached to the next message (same chip as the "@" mention). */
    attachFileToChat(path: string): unknown {
      if (!path || !m.chat) return undefined;
      refs.currentView.value = "chat";
      leaveFullscreen();
      return m.chat.selectMention({ path, name: String(path).split("/").pop() ?? "" });
    },
    openInEditor(path: string, line?: number, column?: number): unknown {
      return m.editor?.openPathFromChat(path, line, column);
    },
    get user() {
      return refs.user;
    },
    get showSidebar() {
      return refs.showSidebar;
    },
    get systemAlert() {
      return state.systemAlert;
    },
    get liveLogs() {
      return state.liveLogs;
    },
    get appInfo() {
      return state.appInfo;
    },
    get showExportMenu() {
      return state.showExportMenu;
    },
    get adminAppUrl() {
      return state.adminAppUrl;
    },
    get mainAppUrl() {
      return state.mainAppUrl;
    },
    get features() {
      return refs.features;
    },
    get welcomeConfig() {
      return m.auth ? m.auth.welcomeConfig : null;
    },
    get showNewUserModal() {
      return m.auth ? m.auth.showNewUserModal : undefined;
    },
    get themeApi() {
      const r = m.settings;
      return r
        ? { toggleThemeMode: r.toggleThemeMode, setAppSkin: r.setAppSkin, skins: r.APP_SKINS.value }
        : null;
    },
    get currentSkin() {
      return m.settings ? m.settings.currentSkin : null;
    },
    reloadAppSkins(): unknown {
      return m.settings ? m.settings.loadAppSkins() : Promise.resolve(false);
    },
    get pinnedServers() {
      return m.settings ? m.settings.pinnedServers : undefined;
    },
    get chats() {
      return m.chat ? m.chat.chats : undefined;
    },
    get currentChatTitle() {
      return m.chat ? m.chat.currentChatTitle : null;
    },
    get fileInput() {
      return m.editor ? m.editor.fileInput : null;
    },
    openFile(path: string): unknown {
      return m.editor ? m.editor.openFile(path) : null;
    },
    get showEditor() {
      return m.editor ? m.editor.showEditor : undefined;
    },
    get monacoRef() {
      return m.editor ? m.editor.monacoRef : undefined;
    },
    get models() {
      return m.editor ? m.editor.models : undefined;
    },
    get openTabs() {
      return m.editor ? m.editor.openTabs : undefined;
    },
    get availableModels() {
      return m.chat ? m.chat.availableModels : null;
    },
    get activeModelIds() {
      return m.chat ? m.chat.activeModelIds : null;
    },
    get selectedModel() {
      return m.chat ? m.chat.selectedModel : null;
    },
    checkAuth(): Promise<unknown> {
      return m.auth ? m.auth.checkAuth() : Promise.resolve();
    },
    loadChatsList(): unknown {
      return m.chat ? m.chat.loadChatsList() : Promise.resolve();
    },
    openChatById(id: unknown): void {
      l.showChat(id);
    },
    loadAvailableModels(): Promise<unknown> {
      return m.chat ? m.chat.loadAvailableModels() : Promise.resolve();
    },
    autoResize(): void {
      m.chat?.autoResize();
    },
    loadSandboxFiles(): unknown {
      return m.editor ? m.editor.loadSandboxFiles() : Promise.resolve();
    },
    updateEditor(path: string, content: string, onDisk?: unknown): Promise<unknown> {
      return m.editor ? m.editor.updateEditor(path, content, onDisk as never) : Promise.resolve();
    },
    editorIsViewerPath(path: string): boolean {
      return m.editor ? m.editor.officeIsViewerPath(path) : false;
    },
    editorRefreshViewer(path: string): Promise<unknown> {
      return m.editor ? Promise.resolve(m.editor.editorRefreshViewer(path)) : Promise.resolve();
    },
    capturePreWrite(path: string): string | null {
      return m.editor ? m.editor.capturePreWrite(path) : null;
    },
    showDiffForMessage(path: string, before: unknown): unknown {
      return m.editor?.showDiffForMessage(path, before as never);
    },
    showToolDiff(path: string, before: unknown): unknown {
      return m.editor?.showToolDiff(path, before as never);
    },
    streamOpenForWrite(
      path: string,
      o: { append: boolean; preloadContent: string | null },
    ): Promise<boolean> {
      return m.editor ? m.editor.streamOpenForWrite(path, o) : Promise.resolve(false);
    },
    streamLocateEdit(path: string, o: Record<string, unknown>): Promise<boolean> {
      return m.editor ? m.editor.streamLocateEdit(path, o as never) : Promise.resolve(false);
    },
    streamWriteChunk(path: string, chunk: string): void {
      m.editor?.streamWriteChunk(path, chunk);
    },
    streamFinalize(
      path: string,
      o: { success: boolean; finalContent?: string | null; disk?: unknown },
    ): unknown {
      return m.editor ? m.editor.streamFinalize(path, o as never) : Promise.resolve();
    },
    isStreamActive(path: string): boolean {
      return m.editor ? m.editor.isStreamActive(path) : false;
    },
    checkExternalModsSoon(delay?: number): void {
      m.editor?.checkExternalModsSoon(delay);
    },
    getStreamPreSnapshot(path: string): string | null {
      return m.editor ? m.editor.getStreamPreSnapshot(path) : null;
    },
    loadUsers(): unknown {
      return m.admin ? m.admin.loadUsers() : Promise.resolve();
    },
    loadSettingsData(): unknown {
      return m.settings ? m.settings.loadSettingsData() : Promise.resolve();
    },
    closeSettings(skipConfirm?: boolean): unknown {
      return m.settings?.closeSettings(skipConfirm);
    },
    openSettingsTab(tab: string): unknown {
      return m.settings?.openSettingsTab(tab);
    },
    /** Key of the guide section matching the current screen; help opens there when no section is asked for. */
    helpContext(): string {
      return helpKey(refs.currentView.value, !!m.editor?.showEditor.value, !!refs.currentChatId.value);
    },
    openHelp(section?: string): unknown {
      return m.settings?.openHelp(section);
    },
    /** `/agents` command: opens the page, turns the account's subagents on or off. */
    get agentsCommand(): AgentsSlash | null {
      const r = m.settings;
      if (!r) return null;
      return {
        available: () => !!refs.features.value["agents"],
        active: () => !!refs.settings.value.agents_enabled,
        open: () => this.openAgentsPage(),
        toggle: async (on: boolean) => {
          refs.settings.value.agents_enabled = on;
          await r.persistAgentsEnabled();
        },
      };
    },
    onMemoryChanged(): unknown {
      return m.settings?.loadUserMemory();
    },
    stopSpeaking(): unknown {
      return m.chat?.stopSpeaking();
    },
    openTemplate(t: unknown): unknown {
      return m.chat?.openTemplate(t as never);
    },
    loadMcpUserCategories(): unknown {
      return m.chat ? m.chat.loadMcpUserCategories() : Promise.resolve();
    },
    /** Opens the Agents page on the grid and reloads its data (settings, tool categories, shipped templates). */
    async openAgentsPage(): Promise<void> {
      m.settings?.cancelAgentForm();
      refs.currentView.value = "agents";
      await Promise.all([
        m.settings?.loadSettingsData(),
        m.chat?.loadMcpUserCategories(),
        m.settings?.loadAgentTemplates(true),
      ]).catch((err: unknown) => {
        log.warn("[app] agents page data load failed", err);
        chrome.showToast(t("shell:agents_page.load_failed"), "error");
      });
    },
    /** Closes the Agents page back to the chat, the agent draft dropped. */
    closeAgentsPage(): void {
      m.settings?.cancelAgentForm();
      refs.currentView.value = "chat";
    },
    openSkillsTab(): unknown {
      return m.skills ? m.skills.openSkillsTab() : Promise.resolve();
    },
    loadPublicConfig(): unknown {
      return m.auth ? m.auth.loadPublicConfig() : Promise.resolve();
    },
    /** Voluntary sign-out (`explicit`): the running generation stops; an expiry lets it finish. */
    resetChatOnLogout(explicit?: boolean): unknown {
      return m.chat?.resetOnLogout(explicit);
    },
    /** Resume snapshot of the current account (keyed per account) and the account-less historical key. */
    clearSavedSession(): void {
      l.session().purgeSession(refs.user.value);
    },
    rescueEditorBuffers(): unknown {
      return m.editor ? m.editor.rescueDirtyBuffers().saved : 0;
    },
    resetEditorOnLogout(): unknown {
      return m.editor?.resetOnLogout();
    },
    /** The single "dead session" entry point: a toast, then the sign-in screen (purge by the `user` watcher). */
    handleSessionExpired,
    onNotificationEvent(data: unknown): void {
      l.notifs().onNotificationEvent(data);
    },
    /** Catch-up after the system stream reconnects: the full list if the panel is open, otherwise the counter. */
    refreshNotifBadge(): void {
      if (isConsolePage()) return;
      const n = l.notifs();
      void (n.showNotifPanel.value ? n.loadNotifications() : n.refreshNotifUnread());
    },
    notifyChatDone(id: string, title: string): void {
      l.notifs().notifyChatDone(id, title);
    },
    notifyChatError(id: string, title: string, detail?: unknown): void {
      l.notifs().notifyChatError(id, title, detail);
    },
    onAnnotationFrame(data: unknown): unknown {
      return m.studio?.applyFrame(data as never);
    },
    currentModelId(): string | null {
      return m.chat ? m.chat.selectedModel.value : null;
    },
    currentConnectorId(): string | number | null {
      return m.chat?.selectedConnector.value || null;
    },
    /** Models of an inference server (Studio, routines); the chat's server without an id. */
    engineModels(connector: unknown): unknown[] {
      if (!m.chat) return [];
      if (!connector) return m.chat.availableModels.value || [];
      const byConnector = (m.chat.pickerConnModels.value || {}) as Record<string, unknown[] | undefined>;
      return byConnector[String(connector)] || [];
    },
    _lockAutoScroll(): void {
      l.scrollLock.apply();
    },
  };
}

interface RootOptions {
  readonly modules?: OptionalModules;
}

export function createRoot(options: RootOptions = {}) {
  const optional = options.modules ?? {};
  const consoleOnly = isConsolePage();

  // ── Shared state ────────────────────────────────────────────────────────
  const user = ref<RootUser | null>(null);
  const settings = ref<RootSettings>({
    enable_editor: true,
    enable_preview: false,
    editor_ratio: 50,
    chat_width: 70,
    assistant_name: "Elpis",
    // Appearance of this browser's last account, already applied before the first render: the settings confirm it.
    ...skinSettings(),
    ui_motion: storedMotionChoice(),
    system_prompt: "",
    mcp_servers: [],
    sandbox_path_display: "",
    enable_model_selector: false,
  });
  const config = ref<RootConfig>({
    active_mcp_ids: [],
  });
  const messages = ref<ChatMessageData[]>([]) as Ref<ChatMessageData[]>;
  const currentChatId = ref<string | null>(null);
  const inputMessage = ref("");
  const inputRef: Ref<HTMLTextAreaElement | null> = ref(null);
  const isStreaming = ref(false);
  const isAdminView = ref(false);
  const isUserScrolling = ref(false);
  const currentView = ref("chat");
  // Collapsed under 1024 px: otherwise the overlaid sidebar hides the whole chat at start-up.
  const showSidebar = ref(typeof window === "undefined" || window.innerWidth >= 1024);
  const systemAlert = ref("");
  const showInfoModal = ref(false);
  const showExportMenu = ref(false);
  // "More" submenu of the side panel (Library, Studio, Agents): the Escape cascade closes it.
  const pagesMenuOpen = ref(false);
  const imgZoom = ref<string | null>(null);
  // A single live log: the system stream writes to it, the console reads it.
  const liveLogs = ref<unknown[]>([]);
  const appInfo = ref<Record<string, unknown>>({
    name: "Elpis",
    version: PRODUCT_VERSION,
    teamName: "",
    engine: "llama.cpp",
    description: "",
    iconType: "phosphor",
    icon: "ph-robot",
    iconColor: "#ffffff",
    iconBg: "#0f172a",
    logoBb64: "",
    logoUrl: ELPIS_LOGO,
  });
  // Assistant avatar everywhere: the application logo (console › General), otherwise Elpis'.
  const appLogo = computed(() =>
    typeof appInfo.value["logoUrl"] === "string" && appInfo.value["logoUrl"]
      ? appInfo.value["logoUrl"]
      : ELPIS_LOGO,
  );

  const toasts = createToasts();
  const announcer = createAnnouncer();
  const modal = createModal();
  const menu = createContextMenu();

  // ── Navigation between processes (split mode) ───────────────────────────
  const adminAppUrl = ref(typeof window.__ADMIN_APP_URL__ === "string" ? window.__ADMIN_APP_URL__ : "");
  const mainAppUrl = ref(typeof window.__MAIN_APP_URL__ === "string" ? window.__MAIN_APP_URL__ : "");
  // Instance flags (/api/public-config); voice is false by default (no button that appears then disappears).
  const features = ref<Record<string, boolean>>({
    agents: true,
    office_preview: true,
    voice_stt: false,
    voice_tts: false,
  });

  const m = EMPTY_MODULES();
  const session = new SessionManager();
  const http = new HttpClient(session);
  const showSignedOut = (): void => {
    user.value = null;
  };
  const sessionGuard = attachSessionDisplay({
    session,
    showToast: toasts.showToast,
    showSignedOut,
    showPasswordChange() {
      const required = m.auth?.mustChangePassword;
      if (!required || required.value) return false;
      required.value = true;
      return true;
    },
  });
  const httpLegacy = createHttpLegacy({
    session,
    showToast: toasts.showToast,
    showSignedOut,
    handleSessionExpired: sessionGuard.handleSessionExpired,
  });
  const fetchAuth = httpLegacy.fetchAuth;

  // Split mode with no known address: same deduction as the server (paired port, otherwise the proxy's /admin).
  function inferredConsoleAddress(): string {
    try {
      const u = new URL(window.location.href);
      if (u.port === "8001") return `${u.protocol}//${u.hostname}:8002/admin`;
      return `${u.origin}/admin`;
    } catch (err) {
      log.debug("[app] page URL unreadable, no console address deduced", err);
      return "";
    }
  }

  /** "Admin" button: the other process in split mode, otherwise the console inside the page (optional tab). */
  function goToAdmin(tab?: unknown): void {
    const t = typeof tab === "string" && tab ? tab : "";
    const anchor = t ? "#" + t : "";
    if (adminAppUrl.value) {
      window.location.href = adminAppUrl.value + anchor;
      return;
    }
    const mode = typeof window.__APP_MODE__ === "string" ? window.__APP_MODE__ : "";
    if (mode === "main" || mode === "admin") {
      const deduced = inferredConsoleAddress();
      if (deduced) {
        window.location.href = deduced + anchor;
        return;
      }
    }
    void m.admin?.loadUsers();
    if (t) void m.admin?.goAdminPage(t);
    isAdminView.value = true;
  }

  /** "Back to chat": console exit guard, then fold back into the page or return to the other process. */
  async function goToMainApp(): Promise<void> {
    if (m.admin && !(await m.admin.adminConfirmLeave())) return;
    if (!consoleOnly) {
      isAdminView.value = false;
      return;
    }
    window.location.href = mainAppUrl.value || "/";
  }

  const refs: RootRefs = {
    user,
    settings,
    config,
    messages,
    currentChatId,
    inputMessage,
    inputRef,
    isStreaming,
    isAdminView,
    isUserScrolling,
    currentView,
    showSidebar,
    features,
    editorStylesheet: ref(""),
  };

  const scrollLock = { apply: (): void => {} };
  // Created after the context, which reads them at call time.
  let notifs: ReturnType<typeof createNotifications> | null = null;
  let tabSession: ReturnType<typeof createTabSession> | null = null;

  function openChat(id: unknown): void {
    if (id == null) return;
    if (notifs) notifs.showNotifPanel.value = false;
    if (isAdminView.value) isAdminView.value = false;
    currentView.value = "chat";
    void m.chat?.loadChat(String(id as string));
  }

  const ctx = createCtx({
    m,
    refs,
    chrome: { ...toasts, ...announcer, ...modal },
    http,
    fetchAuth,
    handleSessionExpired: sessionGuard.handleSessionExpired,
    state: { systemAlert, liveLogs, appInfo, showExportMenu, adminAppUrl, mainAppUrl },
    notifs: () => notifs as ReturnType<typeof createNotifications>,
    session: () => tabSession as ReturnType<typeof createTabSession>,
    showChat: openChat,
    scrollLock,
  });
  const moduleContext: ModuleContext = { session, http, refs, ctx };

  // ── Modules ─────────────────────────────────────────────────────────────
  // Each module types its own refs: the root passes them the same shared refs.
  const chatRefs = refs as unknown as ChatRootRefs;
  m.auth = mountModule("setupAuth", () =>
    setupAuth(
      refs as unknown as Parameters<typeof setupAuth>[0],
      ctx as unknown as Parameters<typeof setupAuth>[1],
      {
        session,
        http,
      },
    ),
  );
  m.chat = mountModule("setupChat", () =>
    setupChat(session, chatRefs, ctx as unknown as ChatContext, {
      sampling: (r, c) => setupSampling(Vue, r, c),
      voice: (r, c) => createVoice(r, c),
      images: (r, c) => createImages(createImagesApi(http), r, c),
      secrets: () => createSecretsApi(http),
    }),
  );
  m.editor =
    mountModule("setupEditor", optional.editor && (() => optional.editor?.(moduleContext) ?? null)) ?? null;
  m.admin = mountModule("setupAdmin", () =>
    setupAdmin(
      Vue,
      refs as unknown as Parameters<typeof setupAdmin>[1],
      ctx as unknown as Parameters<typeof setupAdmin>[2],
      http,
    ),
  );
  m.settings = mountModule("setupSettings", () =>
    setupSettings(
      Vue,
      refs as unknown as Parameters<typeof setupSettings>[1],
      ctx as unknown as Parameters<typeof setupSettings>[2],
      http,
    ),
  );
  m.adminSkins = mountModule("setupAdminSkins", () => setupAdminSkins(ctx, http));
  m.adminRuns = mountModule("setupAdminRuns", () => setupAdminRuns(http));
  m.skills =
    mountModule("setupSkillsMenu", optional.skills && (() => optional.skills?.(moduleContext) ?? null)) ??
    null;
  m.routines =
    mountModule(
      "setupRoutinesMenu",
      optional.routines && (() => optional.routines?.(moduleContext) ?? null),
    ) ?? null;
  m.studio =
    mountModule("setupStudioMenu", optional.studio && (() => optional.studio?.(moduleContext) ?? null)) ??
    null;
  m.mascot =
    mountModule("setupMascotte", optional.mascot && (() => optional.mascot?.(moduleContext) ?? null)) ?? null;
  m.studioChat =
    mountModule(
      "setupStudioChat",
      optional.studioChat && (() => optional.studioChat?.(moduleContext, m.studio) ?? null),
    ) ?? null;
  m.studioAuto =
    mountModule(
      "setupStudioAutomation",
      optional.studioAuto && (() => optional.studioAuto?.(moduleContext, m.studio, m.studioChat) ?? null),
    ) ?? null;

  // Leaving Studio by any path stops its mini-chat and an armed drag.
  watch(currentView, (v, before) => {
    if (before === "studio" && v !== "studio") {
      try {
        m.studioChat?.studioChatStop();
      } catch (err) {
        log.debug("[app] studio chat already stopped", err);
      }
      try {
        m.studioChat?.cancelStudioDrag();
      } catch (err) {
        log.debug("[app] studio drag not armed", err);
      }
    }
  });

  // ── Context menu: actions (chats, files, folders, explorer background) ──
  function handleContextAction(action: string): void {
    const item: ContextMenuItem | null = menu.contextMenu.value.item;
    const type = menu.contextMenu.value.type;
    menu.closeContextMenu();
    if (!item) return;
    if (type === "chat") {
      const c = m.chat;
      const id = String(item.id ?? "");
      if (action === "rename") void c?.renameChat(id, String(item.title ?? ""));
      if (action === "archive") void c?.archiveChat(id);
      if (action === "delete") void c?.deleteChat(id);
      return;
    }
    const ed = m.editor;
    if (!ed) return;
    const path = String(item.path ?? "");
    let parent = "";
    if (type === "folder") parent = path;
    else if (type === "file" && path.includes("/")) parent = path.substring(0, path.lastIndexOf("/"));
    if (action === "new_file") void ed.createFile(parent);
    if (action === "new_folder") void ed.createFolder(parent);
    if (action === "rename") void ed.renameItem(path);
    if (action === "copy_path") void ed.copyTabPath(path);
    if (action === "download") void ed.downloadFile(path);
    if (action === "delete") void ed.deleteFile(path);
    if (action === "duplicate") void ed.duplicateItem(path);
    if (action === "attach_chat") void ed.attachToChat(path);
    if (action === "terminal_here") void ed.openTerminalHere(type === "folder" ? path : parent);
    if (action === "collapse_all") ed.collapseAllFolders();
  }

  const sandboxImport = createSandboxImport({
    http,
    showToast: toasts.showToast,
    handleSessionExpired: sessionGuard.handleSessionExpired,
    editor: () => m.editor,
  });

  // ── Console: loaders of the displayed page (console registry) ───────────
  trackConsoleLoading(
    isAdminView,
    () => m.admin,
    () => [m.admin, m.adminSkins, m.adminRuns],
  );

  const chatScroll = createChatScroll({
    container: () => m.chat?.chatContainer.value,
    isUserScrolling,
    onChatScroll: () => m.chat?.onChatScroll(),
  });
  scrollLock.apply = chatScroll.lockAutoScroll;

  notifs = createNotifications({
    http,
    user,
    showToast: toasts.showToast,
    announce: announcer.announce,
    openChatById: openChat,
    routines: () => m.routines,
  });
  const n = notifs;

  tabSession = createTabSession({
    user,
    messages,
    currentChatId,
    http,
    showToast: toasts.showToast,
    chat: () => m.chat,
  });
  const tabs = tabSession;

  const onGlobalClick = createOutsideClick({
    modules: m,
    isMenuOpen: () => menu.contextMenu.value.isOpen,
    closeMenu: menu.closeContextMenu,
    showExportMenu,
    showNotifPanel: n.showNotifPanel,
  });
  const keyboard = createKeyboard({
    modules: m,
    modalState: modal.modalState,
    contextMenu: menu.contextMenu,
    showInfoModal,
    imgZoom,
    showNotifPanel: n.showNotifPanel,
    pagesMenuOpen,
    currentView,
    inputMessage,
    inputRef,
    handleModalCancel: modal.handleModalCancel,
    closeContextMenu: menu.closeContextMenu,
  });

  // ── Life cycle ──────────────────────────────────────────────────────────
  const onBeforeUnload = (): void => tabs.saveSession();
  const onOpenRoutine = (ev: Event): void =>
    void n.openRoutine((ev as CustomEvent<{ id?: unknown }>).detail?.id);
  /** Agent saved by the assistant: Agents page reloaded, the agent's sheet opened if it is listed. */
  const onOpenAgent = (ev: Event): void => {
    const name = (ev as CustomEvent<{ name?: unknown }>).detail?.name;
    void ctx.openAgentsPage().then(() => {
      const agent = m.settings?.agentBank.value.find((a) => !a.template && a.name === name);
      if (agent) m.settings?.startEditAgent(agent);
    });
  };
  const onSkinCorrection = (ev: Event): void => {
    const text = (ev as CustomEvent<{ text?: unknown }>).detail?.text;
    if (typeof text !== "string" || !text) return;
    inputMessage.value = draftWithCorrection(inputMessage.value, text);
    inputRef.value?.focus();
  };
  onMounted(async () => {
    document.addEventListener("click", onGlobalClick);
    // Capture: before the browser's and the components' handlers (Escape cascade).
    document.addEventListener("keydown", keyboard.onGlobalKeydown, { capture: true });
    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener(EVT_OPEN_ROUTINE, onOpenRoutine);
    window.addEventListener(EVT_OPEN_AGENT, onOpenAgent);
    window.addEventListener(SKIN_CORRECTION_EVENT, onSkinCorrection);
    document.addEventListener("dragend", sandboxImport.dragEnd);
    // Capture: before any stopPropagation of the tree rows.
    document.addEventListener("drop", sandboxImport.dragEnd, true);
    document.addEventListener("visibilitychange", n.applyTitleBadge);
    // The sign-in that follows is applied by the account watcher, once.
    await m.auth?.checkAuth(m.auth.loadPublicConfig());
  });

  onUnmounted(() => {
    document.removeEventListener("click", onGlobalClick);
    document.removeEventListener("keydown", keyboard.onGlobalKeydown, { capture: true });
    window.removeEventListener("beforeunload", onBeforeUnload);
    window.removeEventListener(EVT_OPEN_ROUTINE, onOpenRoutine);
    window.removeEventListener(EVT_OPEN_AGENT, onOpenAgent);
    window.removeEventListener(SKIN_CORRECTION_EVENT, onSkinCorrection);
    document.removeEventListener("dragend", sandboxImport.dragEnd);
    document.removeEventListener("drop", sandboxImport.dragEnd, true);
    document.removeEventListener("visibilitychange", n.applyTitleBadge);
    m.chat?.disconnectSystemEvents();
    m.admin?.stopDashboardPolling();
    m.admin?.stopOverviewPolling();
    m.settings?.stopInboxPolling();
  });

  const attempt = (f: () => unknown): void => {
    try {
      void f();
    } catch (err) {
      log.warn("[app] session lifecycle step failed", err);
    }
  };

  // An account arrives (not a re-read of the same one): system stream, inbox, notifications, resume. It leaves: full purge.
  const accountId = (): number | null => user.value?.id ?? null;
  watch(accountId, (id, before) => {
    if (id !== null && tabs.resumeOAuth()) return;
    if (id !== null) {
      m.chat?.connectSystemEvents();
      // Console only: no inbox, no notifications, no resume (routes absent from the administration port).
      if (consoleOnly) return;
      m.settings?.startInboxPolling();
      void n.loadNotifications();
      tabs.restoreSession();
      return;
    }
    m.settings?.stopInboxPolling();
    n.resetNotifications();
    openingChat.value = null;
    forgetPreload();
    messages.value = [];
    if (m.chat) m.chat.chats.value = [];
    if (m.routines) m.routines.routines.value = [];
    currentChatId.value = null;
    isAdminView.value = false;
    // Unsaved changes set aside before the purge, restorable on sign-in.
    attempt(() => m.editor?.rescueDirtyBuffers());
    const ed = m.editor;
    if (ed) {
      ed.showEditor.value = false;
      ed.openTabs.value = [];
      for (const model of Object.values(ed.models)) {
        try {
          model?.dispose();
        } catch (err) {
          log.debug("[app] editor model already disposed", err);
        }
      }
      for (const k of Object.keys(ed.models)) delete ed.models[k];
    }
    attempt(() => ctx.resetChatOnLogout());
    attempt(() => ctx.resetEditorOnLogout());
    isStreaming.value = false;
    attempt(() => m.admin?.stopDashboardPolling());
    attempt(() => m.admin?.stopOverviewPolling());
    // Windows outside the "signed in" blocks would be painted over the sign-in card.
    const f = modal.modalState.value;
    if (f.isOpen) {
      attempt(() => f.resolve?.(false));
      f.isOpen = false;
    }
    attempt(() => ctx.closeSettings(true));
    currentView.value = "chat";
    attempt(() => m.studio?.clearStudio());
    attempt(() => m.studioAuto?.resetAutomation());
    // Diagram zoom (outside Vue) and image zoom: they survived above the sign-in screen.
    try {
      document
        .querySelectorAll<HTMLElement & { _elpisClose?: () => void }>(".elpis-diagram-zoom-overlay")
        .forEach((el) => {
          try {
            if (el._elpisClose) el._elpisClose();
            else el.remove();
          } catch (err) {
            log.debug("[app] zoom overlay close failed, removed instead", err);
            el.remove();
          }
        });
    } catch (err) {
      log.debug("[app] zoom overlays not cleaned", err);
    }
    imgZoom.value = null;
    attempt(() => m.admin?.closeTransferModal());
    // Snapshot of the outgoing account (key derived from the old account, not from the new `null`).
    tabs.purgeSession(before === null ? null : { id: before });
  });

  // Sidebar history, grouped by date (the rename flag follows the projection).
  const groupedHistory = computed(() => {
    const list = m.chat?.chats.value ?? [];
    const items = list.map((ch) => ({
      id: ch.id,
      title: ch.title,
      updated_at: ch.updated_at,
      kind: "chat",
      _renamed: ch._renamed || false,
    }));
    if (!items.length) return [];
    const norm = (ts: unknown): number => {
      const v = Number(ts) || 0;
      return !v ? 0 : v > 1e12 ? v : v * 1000;
    };
    items.sort((a, b) => norm(b.updated_at) - norm(a.updated_at));
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const yesterday = today - 86400000;
    const week = today - 7 * 86400000;
    const buckets = [
      { key: "today", label: t("shell:history.today"), items: [] as typeof items },
      { key: "yesterday", label: t("shell:history.yesterday"), items: [] as typeof items },
      { key: "week", label: t("shell:history.last_7_days"), items: [] as typeof items },
      { key: "older", label: t("shell:history.older"), items: [] as typeof items },
    ];
    for (const it of items) {
      const ts = norm(it.updated_at);
      const t = ts >= today ? 0 : ts >= yesterday ? 1 : ts >= week ? 2 : 3;
      buckets[t]?.items.push(it);
    }
    return buckets.filter((b) => b.items.length);
  });

  // Wanted order: low-priority modules first, the root's own state last (it always wins).
  const rootObject = {
    ...m.admin,
    ...m.adminSkins,
    ...m.adminRuns,
    ...m.settings,
    ...m.skills,
    ...m.routines,
    ...m.studio,
    ...m.mascot,
    openAgentsPage: ctx.openAgentsPage,
    closeAgentsPage: ctx.closeAgentsPage,
    ...m.studioChat,
    ...m.studioAuto,
    ...m.editor,
    ...m.chat,
    openingChat,
    preloadChat: (id: string): void => preload(http, id, session.generation),
    groupedHistory,
    ...m.auth,
    user,
    settings,
    config,
    messages,
    currentChatId,
    inputMessage,
    inputRef,
    isStreaming,
    isAdminView,
    isUserScrolling,
    chatAwayFromBottom: chatScroll.chatAwayFromBottom,
    currentView,
    showSidebar,
    systemAlert,
    showInfoModal,
    appInfo,
    appLogo,
    imgZoom,
    liveLogs,
    showExportMenu,
    pagesMenuOpen,
    notifications: n.notifications,
    notifUnread: n.notifUnread,
    showNotifPanel: n.showNotifPanel,
    toggleNotifPanel: n.toggleNotifPanel,
    loadNotifications: n.loadNotifications,
    markNotifRead: n.markNotifRead,
    markAllNotifsRead: n.markAllNotifsRead,
    deleteNotif: n.deleteNotif,
    clearNotifs: n.clearNotifs,
    openNotifItem: n.openNotifItem,
    notifTimeAgo: n.notifTimeAgo,
    notifyOSEnabled: n.notifyOSEnabled,
    notifyOSSupported: n.notifyOSSupported,
    notifyOSSecure: n.notifyOSSecure,
    toggleNotifyOS: n.toggleNotifyOS,
    notifLoading: n.notifLoading,
    notifError: n.notifError,
    notifHasMore: n.notifHasMore,
    notifNowTick: n.notifNowTick,
    loadMoreNotifs: n.loadMoreNotifs,
    toggleNotifReadState: n.toggleNotifReadState,
    notifIcon: n.notifIcon,
    notifColor: n.notifColor,
    isNotifNew: n.isNotifNew,
    groupedNotifications: n.groupedNotifications,
    closeNotifPanel: n.closeNotifPanel,
    adminAppUrl,
    mainAppUrl,
    features,
    goToAdmin,
    goToMainApp,
    ...toasts,
    ...announcer,
    modalState: modal.modalState,
    modalInputRef: modal.modalInputRef,
    modalCancelRef: modal.modalCancelRef,
    modalDialogRef: modal.modalDialogRef,
    onModalTabKey: modal.onModalTabKey,
    handleModalSubmit: modal.handleModalSubmit,
    handleModalChoice: modal.handleModalChoice,
    modalTypedBlocked: modal.modalTypedBlocked,
    handleModalCancel: modal.handleModalCancel,
    contextMenu: menu.contextMenu,
    openContextMenu: menu.openContextMenu,
    onContextMenuKeydown: menu.onContextMenuKeydown,
    handleContextAction,
    handleExplorerDrop: sandboxImport.handleExplorerDrop,
    onExplorerDragOver: sandboxImport.onExplorerDragOver,
    onExplorerDragLeave: sandboxImport.onExplorerDragLeave,
    explorerDragOver: sandboxImport.explorerDragOver,
    uploadFilesToSandbox: sandboxImport.uploadFilesToSandbox,
    uploadProgress: sandboxImport.uploadProgress,
    cancelSandboxUpload: sandboxImport.cancelSandboxUpload,
    appIconPresets: APP_ICON_PRESETS,
    elpisSanitize: purifier(),
    // The page's base (session and HTTP client), read by the real journeys.
    sessionPage: session,
    httpPage: http,
  };
  return proxyRefs(rootObject);
}

export type Root = ReturnType<typeof createRoot>;
