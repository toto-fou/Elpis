// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/types.ts — common types of the console: host (refs and services), edited configuration, accounts, state shared between families. */
import type * as Vue from "vue";
import type { Ref } from "vue";

import type { EventSourceLike } from "../auth/system-sse";

export type VueApi = Pick<typeof Vue, "computed" | "onUnmounted" | "ref" | "watch">;

interface UtilisateurAdmin {
  username?: string;
  role?: string;
  is_admin?: boolean | number;
  [key: string]: unknown;
}

export interface RefsAdmin {
  user: Ref<UtilisateurAdmin | null>;
  isAdminView?: Ref<boolean>;
}

export interface LogEntry {
  id?: number | string;
  ts?: number;
  service?: string;
  level?: string;
  category?: string;
  message?: string;
  [key: string]: unknown;
}

interface DialogChoice {
  id: string;
  label: string;
  tone: string;
}

interface ApiTheme {
  toggleThemeMode(): unknown;
  setAppSkin(id: string): unknown;
  skins: readonly { id: string; label: string }[];
}

/** Host (root) services the console calls. */
export interface CtxAdmin {
  showToast(message: string, type?: string, options?: { duration?: number }): void;
  openConfirm(
    title: string,
    text: string,
    danger?: boolean,
    label?: string,
    cancel?: string,
  ): Promise<boolean>;
  openChoice(
    title: string,
    text: string,
    choice: DialogChoice[],
    cancel: string,
  ): Promise<string | null | undefined>;
  openTypedConfirm?(title: string, text: string, word: string, label: string): Promise<boolean>;
  nextTick(): Promise<void>;
  handleSessionExpired?(): unknown;
  loadPublicConfig(): unknown;
  liveLogs?: Ref<LogEntry[]>;
  /** Factory of the live log stream (EventSource by default; replaced in the tests). */
  createLogSource?: (url: string) => EventSourceLike;
  showNewUserModal?: Ref<boolean>;
  mainAppUrl?: Ref<string>;
  systemAlert: Ref<string>;
  readonly themeApi?: ApiTheme | null;
}

// ── Edited configuration (config.json) ──────────────────────────────────────
interface DesktopTargetConfig {
  name: string;
  os: string;
  agent_url: string;
  agent_token?: string;
  default: boolean;
  access: string;
  allowed_users: string[];
  [key: string]: unknown;
}

export interface ConfigAdmin {
  skins: { user_custom: boolean; user_max: number; [key: string]: unknown };
  welcome: {
    type: string;
    icon: string;
    width: number;
    height: number;
    image_b64: string;
    scene: {
      mascottes_on: boolean;
      motif: string;
      word_scale: number;
      mascot_scale: number;
      mascottes_actives: string[];
      mascotte_defaut: string;
    };
    [key: string]: unknown;
  };
  maintenance: {
    hour: number;
    metrics_retention_days: number;
    usage_events_retention_days: number;
    session_messages_retention_days: number;
    tool_metrics_retention_days: number;
    routine_runs_retention_days: number;
    [key: string]: unknown;
  };
  security: {
    password_policy: {
      min_length: number;
      require_uppercase: boolean;
      require_lowercase: boolean;
      require_numbers: boolean;
      require_special: boolean;
    };
    session: {
      max_age_sec: number;
      idle_timeout_sec: number;
      cookie_name: string;
      same_site: string;
      https_only: boolean;
      global_min_ts: number;
    };
    https?: { enabled?: boolean; [key: string]: unknown };
    [key: string]: unknown;
  };
  login_page: {
    title: string;
    subtitle: string;
    icon_type: string;
    icon: string;
    icon_color: string;
    icon_bg: string;
    logo_b64: string;
    bg_color: string;
    card_color: string;
    text_color: string;
    btn_color: string;
  };
  app_info: {
    name: string;
    version: string;
    team_name: string;
    engine: string;
    description: string;
    icon_type: string;
    icon: string;
    icon_color: string;
    icon_bg: string;
    logo_b64: string;
    use_welcome_image: boolean;
  };
  llama: {
    engine: string;
    url: string;
    model: string;
    retries: number;
    retry_backoff_sec: number;
    n_ctx: number;
    ip: string;
    port: number;
    timeout_sec: number;
    /** `********` when a key is saved (never the value), empty otherwise. */
    api_key?: string;
    [key: string]: unknown;
  };
  llm: { max_requests_per_user: number; [key: string]: unknown };
  mcp: {
    servers_dir: string;
    tools_cache_ttl_sec: number;
    tokens: { tools_enabled: boolean; tools_families: string; max_days: number; max_per_user: number };
    oauth: { enabled: boolean; dcr_enabled: boolean; access_ttl_s: number; refresh_days: number };
    [key: string]: unknown;
  };
  app: {
    upload_dir: string;
    sandbox_dir: string;
    enable_model_selector?: boolean;
    max_recent_chats?: number;
    [key: string]: unknown;
  };
  features: { office_preview: boolean; [key: string]: unknown };
  /** Interface language of the instance and whether languages in progress are offered. */
  i18n: { default_language: string; preview: boolean };
  vision: { endpoint_url: string; format: string; prompt: string; model: string; passes: number };
  voice: {
    enabled: boolean;
    stt: {
      endpoint_url: string;
      format: string;
      model: string;
      language: string;
      prompt: string;
      token: string;
      logprob_min: number;
      timeout_sec: number;
      max_upload_mb: number;
      max_utterance_sec: number;
      max_concurrent: number;
      verify: boolean;
    };
    tts: {
      endpoint_url: string;
      format: string;
      token: string;
      model: string;
      voice: string;
      speed: number;
      timeout_sec: number;
      max_chars: number;
      max_concurrent: number;
      verify: boolean;
    };
  };
  image: {
    enabled: boolean;
    provider: string;
    url: string;
    model: string;
    verify: boolean;
    ca_pem: string;
    timeout_sec: number;
    max_concurrent: number;
    max_n: number;
    max_side: number;
    default_side: number;
    size_policy: string;
    sizes: string[];
    edit_mode: string;
    keep_per_user: number;
    groups: number[];
    tool_max_calls: number;
    enhance_enabled: boolean;
    [key: string]: unknown;
  };
  video: {
    enabled: boolean;
    url: string;
    verify: boolean;
    ca_pem: string;
    timeout_sec: number;
    max_side: number;
    max_seconds: number;
    [key: string]: unknown;
  };
  desktop: { targets: DesktopTargetConfig[]; screenshot_format: string; screenshot_quality: number };
  [key: string]: unknown;
}
