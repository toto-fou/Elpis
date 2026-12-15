// SPDX-License-Identifier: MIT
/** apps/frontend/src/app/root/domain.ts — injected domains of the root itself: common layer (toasts, modal, context menu) and sign-in cards. */
import type { MethodeConnexionSso } from "@elpis/contracts";
import { inject, provide } from "vue";
import type { InjectionKey } from "vue";

import type { ReturnError } from "../../features/auth/sso";
import type { ModalState, ContextMenuState, Toast } from "./chrome";

export interface ChromeDomain {
  systemAlert: string;
  announcerText: string;
  announcerAssertive: boolean;
  toasts: Toast[];
  removeToast(id: number, withExpiry?: boolean): void;
  pauseToast(id: number): void;
  resumeToast(id: number): void;
  modalState: ModalState;
  modalInputRef: HTMLInputElement | null;
  modalCancelRef: HTMLButtonElement | null;
  modalDialogRef: HTMLElement | null;
  onModalTabKey(e: KeyboardEvent): void;
  handleModalSubmit(): void;
  handleModalChoice(id: string): void;
  modalTypedBlocked(): boolean;
  handleModalCancel(): void;
  contextMenu: ContextMenuState;
  onContextMenuKeydown(e: KeyboardEvent): void;
  handleContextAction(action: string): void;
  /** Explorer multi-selection (absent on the console, which has no editor). */
  explorerMultiCount?: (item: unknown) => number;
}

export interface LoginDomain {
  user: unknown;
  /** True while the session is unknown: the sign-in card is not painted. */
  sessionPending?: boolean;
  mustChangePassword: boolean;
  loginConfig: Record<string, unknown>;
  loginForm: { username: string; password: string };
  loginError: string;
  isLoading: boolean;
  newPasswordForce: string;
  login(): unknown;
  submitForcePasswordChange(): unknown;
  /** External sign-in methods offered; absent or empty: the sign-in screen stays the local form. */
  loginMethods?: readonly MethodeConnexionSso[];
  ssoBusy?: boolean;
  ssoError?: string;
  authReturn?: ReturnError | null;
  proofUsername?: string | null;
  proofPassword?: string;
  proofBusy?: boolean;
  proofError?: string;
  startSso?(id: string): unknown;
  submitProof?(): unknown;
  cancelProof?(): unknown;
}

export const CHROME_KEY: InjectionKey<ChromeDomain> = Symbol("elpis:root:chrome");
export const LOGIN_KEY: InjectionKey<LoginDomain> = Symbol("elpis:root:login");

/** Provides the root's two domains from its object; call it in the root's `setup`. */
export function provideRootDomains(root: object): void {
  provide(CHROME_KEY, root as ChromeDomain);
  provide(LOGIN_KEY, root as LoginDomain);
}

export function rootDomain<T>(key: InjectionKey<T>): T {
  const value = inject(key, null);
  if (value === null) throw new Error(`root domain not provided: ${String(key.description)}`);
  return value;
}
