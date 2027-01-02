// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/types.ts — shared types of the account settings: `settings` document, MCP servers, agents, host context and links between families. */
import type {
  ApprovalMode,
  ApprovalRule,
  BetaChoices,
  BetaState,
  ModeReflexionAgent,
  UserSettings,
} from "@elpis/contracts";
import type * as Vue from "vue";
import type { Ref } from "vue";

import type { HttpClient } from "../../platform/http/client";
import type { Template } from "../chat/composer/templates";

export type VueApi = Pick<typeof Vue, "computed" | "nextTick" | "ref" | "watch">;

export interface McpPair {
  name: string;
  value: string;
  has_value: boolean;
}

export interface McpServer {
  id: string;
  name: string;
  type: string;
  url: string;
  command: string;
  visible: boolean;
  auth_mode?: string;
  auth_user?: string;
  auth_secret?: string;
  has_auth?: boolean;
  headers?: McpPair[];
  env?: McpPair[];
  /** Vault secret unreadable, removed or not carried over: to re-enter. */
  secret_error?: string;
  [key: string]: unknown;
}

export interface PersonalAgent {
  name: string;
  description?: string;
  prompt?: string;
  tool_categories?: string[];
  mcp_server_ids?: string[];
  max_iters?: number;
  enabled?: boolean;
  read_only?: boolean;
  thinking?: ModeReflexionAgent;
  /** The agent may use the account's web session (set only when true). */
  user_browser_session?: true;
  [key: string]: unknown;
}

interface PreferencesImage {
  ratio: string;
  side: number;
  n: number;
  enhance: boolean;
  [key: string]: unknown;
}

/** Account settings fields that the page narrows beyond the contract (the contract keeps them loose: dictionaries or unknown). */
interface NarrowedFields {
  image_prefs?: PreferencesImage;
  custom_agents?: PersonalAgent[];
  shared_mcp_visible?: string[];
  mcp_servers?: McpServer[];
  chat_width?: number;
}

/** The `/api/settings` document as the page holds it: contract types, server-computed values, unknown keys kept. */
export type AppSettings = Omit<UserSettings, keyof NarrowedFields> &
  NarrowedFields & {
    assistant_name?: string;
    sandbox_path_display?: string;
    enable_model_selector?: boolean;
    office_preview?: boolean;
    tool_approvals_defaults?: Partial<Record<ApprovalRule, ApprovalMode>>;
    /** What the account keeps allowed (`approvalLabel`), written by the approval routes. */
    approval_always?: string[];
    beta?: BetaState;
    beta_features?: BetaChoices;
    [key: string]: unknown;
  };

export interface ChatConfig {
  active_mcp_ids: string[];
  [key: string]: unknown;
}

export interface SettingsUser {
  username: string;
  role?: string;
  avatar?: string | null;
  [key: string]: unknown;
}

/** Root refs read by the settings. */
export interface SettingsRefs {
  user: Ref<SettingsUser | null>;
  settings: Ref<AppSettings>;
  config: Ref<ChatConfig>;
  inputMessage: Ref<string>;
  inputRef: Ref<HTMLTextAreaElement | null>;
  editorStylesheet?: Ref<string>;
}

/** Host (root) services the settings call. */
export interface SettingsContext {
  showToast(
    message: string,
    type?: string,
    options?: {
      duration?: number;
      actionLabel?: string;
      onAction?: () => void;
      onExpire?: () => void;
      key?: string;
    },
  ): void;
  /** Typed REST client of the application. */
  http: HttpClient;
  /** Key of the guide section matching the current screen (help window). */
  helpContext?(): string;
  openConfirm(
    title: string,
    text: string,
    danger?: boolean,
    label?: string,
    cancel?: string,
  ): Promise<boolean>;
  openPrompt(title: string, value: string, hint?: string): Promise<string | null | undefined>;
  nextTick?: () => Promise<void>;
  loadAvailableModels?(): Promise<unknown>;
  openAgentsPage?(): unknown;
  openSkillsTab?(): unknown;
  loadSandboxFiles?(): unknown;
  checkExternalModsSoon?(delay: number): unknown;
  loadChatsList?(): unknown;
  /** These chats are gone for good, all those of the list by default: the thread shown leaves with them, with what waited there. */
  leaveDeletedChats?(ids?: readonly string[]): void;
  autoResize?(): unknown;
  /** Fills in a template and inserts it in the message; a trial only shows the window. */
  openTemplate?(template: Template, trial?: boolean): unknown;
  stopSpeaking?(): unknown;
}

/** Result of a targeted persistence: success or not, with replay on failure. */
export interface PersistenceOptions {
  rollback?: () => void;
  okMsg?: string;
  silent?: boolean;
}

export const cloneValue = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));
