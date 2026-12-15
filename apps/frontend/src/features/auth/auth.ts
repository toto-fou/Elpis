// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/auth/auth.ts — sign-in module of the historical scripts (`setupAuth`): me-lite, sign-in, sign-out, accounts. */
import { schemaReponseConnexion, schemaReponseDeconnexion, schemaReponseMoi } from "@elpis/contracts";
import { ref } from "vue";
import type { Ref } from "vue";
import { z } from "zod";

import type { HttpClient } from "../../platform/http/client";
import { setLanguageConfig, t } from "../../platform/i18n";
import { PRODUCT_VERSION } from "../../platform/version";
import { failureMessage } from "../../platform/http/result";
import type { ApiResult } from "../../platform/http/result";
import { logoUrl } from "../common/logo";
import type { SessionAccount, SessionManager } from "./session";
import { httpsUrl, browserEnv, setupSso } from "./sso";
import type { SsoEnv } from "./sso";
import { log } from "../../platform/log";

export type DisplayedUser = SessionAccount;

interface AuthRefs {
  readonly user: Ref<DisplayedUser | null>;
  readonly isAdminView: Ref<boolean>;
  readonly messages: Ref<unknown[]>;
  readonly currentChatId: Ref<unknown>;
  readonly isStreaming: Ref<boolean>;
}

interface Disposable {
  dispose(): void;
}

/** Subset of the root context read by this module; everything is optional (separate console). */
export interface CtxAuth {
  readonly showToast: (message: string, type?: string, options?: { duration?: number }) => void;
  readonly appInfo?: Ref<unknown>;
  readonly adminAppUrl?: Ref<unknown>;
  readonly mainAppUrl?: Ref<unknown>;
  readonly features?: Ref<unknown>;
  readonly chats?: Ref<unknown[]>;
  readonly showEditor?: Ref<boolean>;
  readonly openTabs?: Ref<unknown[]>;
  readonly models?: Record<string, Disposable>;
  readonly monacoRef?: {
    instance: Disposable | null;
    diff: Disposable | null;
    initPromise: unknown;
    originalModel: unknown;
  };
  loadSettingsData?(): unknown;
  loadChatsList?(): unknown;
  loadSandboxFiles?(): unknown;
  loadUsers?(): unknown;
  rescueEditorBuffers?(): unknown;
  resetChatOnLogout?(explicit?: boolean): unknown;
  resetEditorOnLogout?(): unknown;
}

interface AuthDeps {
  readonly session: SessionManager;
  readonly http: HttpClient;
  readonly pageWindow?: ElpisWindow;
  readonly ssoEnv?: SsoEnv;
}

/** Globals set by `index.html`/`admin.html` and read here. */
export interface ElpisWindow {
  __ADMIN_ONLY_MODE__?: unknown;
  __APP_MODE__?: unknown;
  __ADMIN_APP_URL__?: unknown;
  __MAIN_APP_URL__?: unknown;
  location: { href: string };
}

/** Beyond this, the sign-in card shows even if the session is still unknown (a server that does not answer). */
export const SESSION_WAIT_MS = 3000;

const recordSchema = z.record(z.string(), z.unknown());
const publicConfigSchema = z.looseObject({
  welcome: recordSchema.nullish(),
  login_page: recordSchema.nullish(),
  app_info: recordSchema.nullish(),
  app_logo_url: z.unknown().optional(),
  admin_url: z.unknown().optional(),
  main_url: z.unknown().optional(),
  app_mode: z.unknown().optional(),
  features: recordSchema.nullish(),
  i18n: recordSchema.nullish(),
  login_methods: z.unknown().optional(),
  auth_origin: z.unknown().optional(),
});
function orDefault(v: unknown, fallbackValue: unknown): unknown {
  return v ? v : fallbackValue;
}

export function setupAuth(refs: AuthRefs, ctx: CtxAuth, dep: AuthDeps) {
  const { user, isAdminView, messages, currentChatId, isStreaming } = refs;
  const { showToast } = ctx;
  const { session, http } = dep;
  const pageWin = (): ElpisWindow => dep.pageWindow ?? (window as unknown as ElpisWindow);

  /** Refresh started without waiting: a failure is shown, otherwise the list stays stale. */
  function runInBackground(fn: (() => unknown) | undefined): void {
    if (!fn) return;
    const generation = session.generation;
    const r = fn();
    if (r instanceof Promise)
      r.catch((err: unknown) => {
        log.warn("[auth] background refresh failed", err);
        // Session ended meanwhile (401): the expiry is already announced.
        if (!session.isCurrent(generation)) return;
        showToast(t("auth:errors.refresh_failed"), "error");
      });
  }

  const loginForm = ref({ username: "", password: "" });
  const loginError = ref("");
  const isLoading = ref(false);
  // True until the first answer about the session: the sign-in card waits, otherwise it flashes before the application.
  const sessionPending = ref(true);
  const mustChangePassword = ref(false);
  const newPasswordForce = ref("");
  const showNewUserModal = ref(false);
  const newUserForm = ref({ username: "", password: "", role: "user" });
  const welcomeConfig = ref<Record<string, unknown>>({
    type: "image",
    icon: "ph-sparkle text-blue-500",
    width: 112,
    height: 112,
    image_b64: "static/elpis-256.png",
  });
  const loginConfig = ref<Record<string, unknown>>({
    title: "",
    subtitle: "",
    icon_type: "phosphor",
    icon: "ph-robot",
    icon_color: "#ffffff",
    icon_bg: "#2563eb",
    logo_b64: "",
    bg_color: "",
    card_color: "#ffffff",
    text_color: "",
    btn_color: "#0f172a",
  });

  const env = dep.ssoEnv ?? browserEnv;
  const sso = setupSso(
    http,
    {
      fromConsole: () => !!pageWin().__ADMIN_ONLY_MODE__,
      reloadConfig: () => loadPublicConfig(),
    },
    env,
  );
  let returnHandled = false;

  const isSplitMode = (): boolean => {
    const mode = pageWin().__APP_MODE__ || "";
    return mode === "main" || mode === "admin" || !!ctx.adminAppUrl?.value;
  };

  async function loadPublicConfig(): Promise<void> {
    const r = await http.request("/api/public-config", {}, { schema: publicConfigSchema, ignore401: true });
    if (r.type !== "ok") return;
    const data = r.value;
    setLanguageConfig(data.i18n);
    if (data.welcome) {
      const w = data.welcome;
      welcomeConfig.value = {
        type: orDefault(w.type, "icon"),
        icon: String(orDefault(w.icon, "ph-sparkle")).split(" ")[0],
        width: orDefault(w.width, 96),
        height: orDefault(w.height, 96),
        image_b64: orDefault(w.image_b64, "static/elpis-256.png"),
        scene: orDefault(w.scene, null),
      };
    }
    sso.applyConfig(data);
    if (!returnHandled) {
      returnHandled = true;
      void sso.handleReturn();
    }
    if (data.login_page) loginConfig.value = { ...loginConfig.value, ...data.login_page };
    if (data.app_info && ctx.appInfo) {
      const a = data.app_info;
      ctx.appInfo.value = {
        name: orDefault(a.name, "Elpis"),
        version: orDefault(a.version, PRODUCT_VERSION),
        teamName: orDefault(a.team_name, ""),
        engine: orDefault(a.engine, "llama.cpp"),
        description: orDefault(a.description, ""),
        iconType: orDefault(a.icon_type, "phosphor"),
        icon: orDefault(a.icon, "ph-robot"),
        iconColor: orDefault(a.icon_color, "#ffffff"),
        iconBg: orDefault(a.icon_bg, "#0f172a"),
        logoBb64: orDefault(a.logo_b64, ""),
        logoUrl: logoUrl(data.app_logo_url),
      };
    }
    if (typeof data.admin_url === "string" && data.admin_url) {
      pageWin().__ADMIN_APP_URL__ = data.admin_url;
      if (ctx.adminAppUrl && ctx.adminAppUrl.value !== undefined) ctx.adminAppUrl.value = data.admin_url;
    }
    if (typeof data.main_url === "string" && data.main_url) {
      pageWin().__MAIN_APP_URL__ = data.main_url;
      if (ctx.mainAppUrl && ctx.mainAppUrl.value !== undefined) ctx.mainAppUrl.value = data.main_url;
    }
    if (data.app_mode) pageWin().__APP_MODE__ = data.app_mode;
    if (data.features && ctx.features?.value) {
      const f = data.features;
      ctx.features.value = {
        agents: f.agents !== false,
        office_preview: f.office_preview !== false,
        voice_stt: f.voice_stt === true,
        voice_tts: f.voice_tts === true,
      };
    }
  }

  async function refreshSession(pendingConfig?: Promise<unknown>): Promise<void> {
    const adminOnly = !!pageWin().__ADMIN_ONLY_MODE__;
    const generation = session.generation;
    const r = await http.request("/api/me-lite", {}, { schema: schemaReponseMoi, ignore401: true });
    // The public configuration is applied before the session, whatever the order of the answers.
    await pendingConfig;
    if (r.type === "network" && !user.value && session.isCurrent(generation)) {
      loginError.value = t("auth:errors.offline");
    } else if (r.type === "server" && !user.value && session.isCurrent(generation)) {
      loginError.value = t("auth:errors.unavailable_retry");
    }
    if (r.type !== "ok" || !session.isCurrent(generation)) return;
    const data = r.value;
    if (data.logged_in) {
      const account: SessionAccount = {
        id: data.id,
        username: data.username,
        is_admin: data.is_admin,
        role: data.role,
        avatar: data.avatar,
        password_managed: data.password_managed === true,
      };
      session.open(account);
      user.value = account;
      mustChangePassword.value = false;
      if (adminOnly) {
        isAdminView.value = true;
        runInBackground(ctx.loadSettingsData);
      } else {
        const chatsLoad = ctx.loadChatsList?.();
        runInBackground(ctx.loadSettingsData);
        runInBackground(ctx.loadSandboxFiles);
        await chatsLoad;
      }
    } else if ("must_change_password" in data) {
      session.requirePasswordChange();
      user.value = null;
      mustChangePassword.value = true;
    } else {
      if (!session.end("expired")) session.noteSignedOut();
      user.value = null;
      mustChangePassword.value = false;
    }
  }

  /** Reads `/api/me-lite` again, if need be while the public configuration loads; an answer sent before a session change is ignored (generation). */
  async function checkAuth(pendingConfig?: Promise<unknown>): Promise<void> {
    const config = pendingConfig?.catch((err: unknown) => {
      log.warn("[auth] public configuration failed to load", err);
    });
    const fallbackTimer = sessionPending.value
      ? setTimeout(() => {
          sessionPending.value = false;
        }, SESSION_WAIT_MS)
      : null;
    try {
      await refreshSession(config);
    } finally {
      if (fallbackTimer !== null) clearTimeout(fallbackTimer);
      sessionPending.value = false;
    }
  }

  async function login(): Promise<void> {
    if (isLoading.value) return;
    isLoading.value = true;
    loginError.value = "";
    try {
      const r = await http.request(
        "/api/login-lite",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(loginForm.value),
        },
        { schema: schemaReponseConnexion, ignore401: true },
      );
      if (r.type === "ok") {
        const data = r.value;
        loginForm.value = { username: loginForm.value.username, password: "" };
        if (data.must_change_password) {
          session.requirePasswordChange();
          mustChangePassword.value = true;
          return;
        }
        await checkAuth();
        showToast(t("auth:toast.welcome"));
        if (pageWin().__ADMIN_ONLY_MODE__) {
          if (data.is_admin) runInBackground(ctx.loadUsers);
          else {
            showToast(t("auth:toast.admin_required"), "error");
            const loggedOut = await http.request(
              "/api/logout-lite",
              { method: "POST" },
              { schema: schemaReponseDeconnexion.optional(), ignore401: true },
            );
            session.end("logout");
            user.value = null;
            leaveProvider(loggedOut);
          }
        } else if (data.is_admin && !isSplitMode()) {
          isAdminView.value = true;
          runInBackground(ctx.loadUsers);
        }
      } else if (r.type === "network") {
        loginError.value = t("auth:errors.offline");
      } else if ((r.type === "rejected" && r.status === 401) || r.type === "forbidden") {
        loginError.value = t("auth:errors.bad_credentials");
      } else if (r.type === "rejected" && r.status === 429) {
        loginError.value = t("auth:errors.too_many_attempts");
      } else if (r.type !== "aborted" && r.type !== "stale" && r.type !== "expired") {
        loginError.value = t("auth:errors.unavailable_unverified");
      }
    } finally {
      isLoading.value = false;
    }
  }

  /** Message of a failed account action: the server's detail, otherwise `fallback`; nothing after a session end (already announced). */
  function reportFailure(r: ApiResult<unknown>, fallback: string): void {
    const message = failureMessage(r, fallback, { detail: true });
    if (message !== null) showToast(message, "error");
  }

  async function submitForcePasswordChange(): Promise<void> {
    if (!newPasswordForce.value) return;
    isLoading.value = true;
    try {
      const r = await http.request(
        "/api/users/change-password",
        { method: "POST" },
        { json: { new_password: newPasswordForce.value } },
      );
      if (r.type === "ok") {
        mustChangePassword.value = false;
        newPasswordForce.value = "";
        await checkAuth();
        showToast(t("auth:toast.password_updated"));
        if (pageWin().__ADMIN_ONLY_MODE__) {
          if (user.value && user.value.is_admin) runInBackground(ctx.loadUsers);
        } else if (user.value && user.value.is_admin && !isSplitMode()) {
          isAdminView.value = true;
          runInBackground(ctx.loadUsers);
        }
      } else if (r.type === "expired") {
        // No signed-in session to announce here: the sign-in card takes over, with its message.
        mustChangePassword.value = false;
        newPasswordForce.value = "";
        showToast(t("auth:toast.reconnect"), "warning");
      } else {
        reportFailure(r, t("auth:errors.password_change_failed"));
      }
    } finally {
      isLoading.value = false;
    }
  }

  async function createUserAdmin(): Promise<void> {
    if (!newUserForm.value.username || !newUserForm.value.password) return;
    const r = await http.request("/api/admin/users/new", { method: "POST" }, { json: newUserForm.value });
    if (r.type === "ok") {
      showToast(t("auth:toast.user_created"));
      showNewUserModal.value = false;
      newUserForm.value = { username: "", password: "", role: "user" };
      runInBackground(ctx.loadUsers);
    } else {
      reportFailure(r, t("auth:errors.user_create_failed"));
    }
  }

  async function changeUserRole(userId: number | string, role: string): Promise<void> {
    const r = await http.request(
      "/api/admin/users/" + String(userId) + "/role",
      { method: "POST" },
      { json: { role } },
    );
    if (r.type === "ok") showToast(t("auth:toast.role_updated"));
    else reportFailure(r, t("auth:errors.role_change_failed"));
    runInBackground(ctx.loadUsers);
  }

  function attempt(fn: () => unknown): void {
    try {
      fn();
    } catch (err) {
      log.warn("[auth] logout cleanup step failed", err);
    }
  }

  /** After the local sign-out, goes to the provider if the server returns an https address; a navigation failure undoes nothing. */
  function leaveProvider(r: ApiResult<{ logout_url?: string } | undefined>): boolean {
    const url = r.type === "ok" ? httpsUrl(r.value?.logout_url) : null;
    if (url === null) return false;
    try {
      env.navigate(url);
    } catch (err) {
      log.warn("[auth] provider logout navigation failed", err);
      return false;
    }
    return true;
  }

  /** Voluntary sign-out: the only case where the running generation is stopped on the server. */
  async function logout(): Promise<void> {
    attempt(() => ctx.rescueEditorBuffers?.());
    const r = await http.request(
      "/api/logout-lite",
      { method: "POST" },
      { schema: schemaReponseDeconnexion.optional(), ignore401: true },
    );
    if (r.type === "network") {
      showToast(t("auth:errors.logout_unreachable"), "error");
      return;
    }
    session.end("logout");
    user.value = null;
    isAdminView.value = false;
    messages.value = [];
    if (ctx.chats) ctx.chats.value = [];
    currentChatId.value = null;
    if (ctx.showEditor) ctx.showEditor.value = false;
    if (ctx.openTabs) ctx.openTabs.value = [];
    const models = ctx.models;
    if (models) {
      for (const m of Object.values(models)) attempt(() => m.dispose());
      for (const k of Object.keys(models)) delete models[k];
    }
    const monaco = ctx.monacoRef;
    if (monaco) {
      if (monaco.instance) {
        const i = monaco.instance;
        attempt(() => i.dispose());
        monaco.instance = null;
      }
      if (monaco.diff) {
        const d = monaco.diff;
        attempt(() => d.dispose());
        monaco.diff = null;
      }
      monaco.initPromise = null;
      monaco.originalModel = null;
    }
    attempt(() => ctx.resetChatOnLogout?.(true));
    attempt(() => ctx.resetEditorOnLogout?.());
    isStreaming.value = false;
    loginForm.value = { username: "", password: "" };
    loginError.value = "";
    mustChangePassword.value = false;
    newPasswordForce.value = "";
    showToast(t("auth:toast.signed_out"));
    if (leaveProvider(r)) return;
    const f = pageWin();
    if (f.__ADMIN_ONLY_MODE__ && typeof f.__MAIN_APP_URL__ === "string" && f.__MAIN_APP_URL__) {
      const target = f.__MAIN_APP_URL__;
      setTimeout(() => {
        f.location.href = target;
      }, 600);
    }
  }

  return {
    loginForm,
    loginError,
    isLoading,
    sessionPending,
    mustChangePassword,
    newPasswordForce,
    showNewUserModal,
    newUserForm,
    welcomeConfig,
    loadPublicConfig,
    checkAuth,
    login,
    loginConfig,
    ...sso,
    submitForcePasswordChange,
    createUserAdmin,
    changeUserRole,
    logout,
  };
}
