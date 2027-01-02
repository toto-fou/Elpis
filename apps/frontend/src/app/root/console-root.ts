// SPDX-License-Identifier: MIT
/** apps/frontend/src/app/root/console-root.ts — root of the administration console: shared page base, sign-in, appearance, language, help, run details, live events and the console modules; none of the chat's modules. */
import * as Vue from "vue";
import { computed, nextTick, onMounted, onUnmounted, proxyRefs, ref, watch } from "vue";

import { setupAdmin } from "../../features/admin/console";
import { trackConsoleLoading } from "../../features/admin/page-loaders";
import { setupAdminSkins } from "../../features/admin/skins";
import { setupAuth } from "../../features/auth/auth";
import { setupChatSystemSSE } from "../../features/auth/system-sse";
import { setupRunDetails } from "../../features/chat/details-run";
import { ELPIS_LOGO } from "../../features/common/logo";
import { createAppearance } from "../../features/settings/appearance";
import { createSettingsDocument } from "../../features/settings/document";
import { createHelp } from "../../features/settings/help";
import { createLanguageSettings } from "../../features/settings/language";
import { createPersistence } from "../../features/settings/persistence";
import { skinSettings } from "../../features/settings/skin";
import type { AppSettings } from "../../features/settings/types";
import { storedMotionChoice } from "../../platform/motion";
import { createConsoleKeys } from "./console-keys";
import { createNotifications } from "./notifications";
import { attempt, createPageBase } from "./page-base";
import { purgeSession } from "./tab-purge";

/** Icons offered for the home screen. */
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

export function createConsoleRoot() {
  const base = createPageBase(() => auth.mustChangePassword);
  const { user, session, http, chrome, handleSessionExpired } = base;
  const settings = ref<AppSettings>({
    assistant_name: "Elpis",
    // Appearance of this browser's last account, already applied before the first render: the settings confirm it.
    ...skinSettings(),
    ui_motion: storedMotionChoice(),
  });
  // Collapsed under 1024 px: otherwise the overlaid sidebar hides the whole page at start-up.
  const showSidebar = ref(window.innerWidth >= 1024);
  const mainAppUrl = ref(typeof window.__MAIN_APP_URL__ === "string" ? window.__MAIN_APP_URL__ : "");
  const appInfo = ref({ logoUrl: ELPIS_LOGO });
  const isAdminView = computed(() => user.value !== null);

  const ctx = { ...chrome, http, nextTick, handleSessionExpired, mainAppUrl };
  const auth = setupAuth(
    { user },
    { ...ctx, appInfo, loadSettingsData: () => loadSettingsData() },
    { session, http },
  );

  // ── Account: appearance, language, help ─────────────────────────────────
  const persistence = createPersistence(Vue, settings, ctx);
  const appearance = createAppearance(Vue, settings, ctx, persistence, ref(""));
  const language = createLanguageSettings(Vue, settings, persistence);
  const help = createHelp(Vue, ctx);
  const { loadSettingsData } = createSettingsDocument({ user, settings }, ctx, {
    loadAppSkins: appearance.loadAppSkins,
  });
  const runDetails = setupRunDetails(Vue, ctx);

  // ── Live events: restarts, session ends, notifications (toast, system notification, count in the tab title) ──
  const notifs = createNotifications({
    http,
    user,
    showToast: chrome.showToast,
    announce: chrome.announce,
    openChatById: () => undefined,
    routines: () => null,
  });
  const events = setupChatSystemSSE(
    { user, isLoadingModel: ref(false) },
    { systemAlert: chrome.systemAlert, handleSessionExpired, checkAuth: () => auth.checkAuth() },
    { onNotification: notifs.onNotificationEvent },
    { session },
  );

  // ── Console modules ─────────────────────────────────────────────────────
  const adminCtx = {
    ...ctx,
    loadPublicConfig: auth.loadPublicConfig,
    get themeApi() {
      const { toggleThemeMode, setAppSkin, APP_SKINS } = appearance;
      return { toggleThemeMode, setAppSkin, skins: APP_SKINS.value };
    },
    /** Skins changed here: the list, and the skin this account now gets. */
    reloadAppSkins: () => loadSettingsData(undefined, false),
  };
  const admin = {
    ...setupAdmin(Vue, { user, isAdminView }, adminCtx, http),
    ...setupAdminSkins(adminCtx, http),
  };
  trackConsoleLoading(
    isAdminView,
    () => admin,
    () => [admin],
  );

  /** "Back to chat": the exit guard, then the chat's page. */
  async function goToMainApp(): Promise<void> {
    if (await admin.adminConfirmLeave()) window.location.href = mainAppUrl.value || "/";
  }

  // ── Life cycle ──────────────────────────────────────────────────────────
  const onKeydown = createConsoleKeys({
    admin,
    modalState: chrome.modalState,
    handleModalCancel: chrome.handleModalCancel,
    showHelpModal: help.showHelpModal,
    runDetails: runDetails.runDetails,
    closeRunDetails: runDetails.closeRunDetails,
  });
  onMounted(async () => {
    // Capture: before the browser's and the components' handlers (Escape cascade).
    document.addEventListener("keydown", onKeydown, { capture: true });
    document.addEventListener("visibilitychange", notifs.applyTitleBadge);
    // The sign-in that follows is applied by the account watcher, once.
    await auth.checkAuth(auth.loadPublicConfig());
  });
  onUnmounted(() => {
    document.removeEventListener("keydown", onKeydown, { capture: true });
    document.removeEventListener("visibilitychange", notifs.applyTitleBadge);
    events.disconnectSystemEvents();
    admin.followActivity(null);
    admin.followOverview(null);
  });

  let last: number | null = null;
  // An account arrives (not a re-read of the same one): event stream. It leaves: nothing of it stays, on screen or in the tab.
  watch(
    () => user.value?.id ?? null,
    (id, before) => {
      if (id !== null) {
        // Another person in the same tab: nothing typed by the one before stays in memory.
        if (last !== null && last !== id) return location.reload();
        last = id;
        return events.connectSystemEvents();
      }
      notifs.resetNotifications();
      attempt(events.disconnectSystemEvents);
      attempt(() => admin.followActivity(null));
      attempt(() => admin.followOverview(null));
      base.closeOverlays();
      attempt(admin.closeTransferModal);
      purgeSession({ id: before });
    },
  );

  return proxyRefs({
    ...admin,
    ...appearance,
    ...language,
    ...help,
    ...runDetails,
    ...auth,
    ...chrome,
    user,
    settings,
    showSidebar,
    appLogo: computed(() => appInfo.value.logoUrl),
    mainAppUrl,
    goToMainApp,
    appIconPresets: APP_ICON_PRESETS,
  });
}
