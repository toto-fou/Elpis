// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/types.ts — common types of the console: host (refs and services) and log entries. */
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
  /** Confirmation of an irreversible action by typing a word. */
  openTypedConfirm(title: string, text: string, word: string, label: string): Promise<boolean>;
  nextTick(): Promise<void>;
  handleSessionExpired?(): unknown;
  loadPublicConfig(): unknown;
  /** Factory of the live log stream (EventSource by default; replaced in the tests). */
  createLogSource?: (url: string) => EventSourceLike;
  showNewUserModal?: Ref<boolean>;
  mainAppUrl?: Ref<string>;
  systemAlert: Ref<string>;
  readonly themeApi?: ApiTheme | null;
}
