// SPDX-License-Identifier: MIT
/** apps/frontend/src/app/root/domain.ts — injected domains of the root itself: common layer (toasts, modal) and sign-in cards. */
import type { MethodeConnexionSso } from "@elpis/contracts";
import type { InjectionKey } from "vue";

import type { ReturnError } from "../../features/auth/sso";
import type { ModalState, Toast } from "./chrome";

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
