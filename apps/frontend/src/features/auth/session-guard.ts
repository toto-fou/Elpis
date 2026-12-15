// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/auth/session-guard.ts — the single session guard: shows an unwanted session end (toasts, sign-in card) and checks that the starting session is still alive. */
import { getCurrentScope, onScopeDispose } from "vue";

import { t } from "../../platform/i18n";
import type { SessionManager } from "./session";

type Toast = (message: string, type?: string, options?: { duration?: number }) => void;

interface DisplayDeps {
  readonly session: SessionManager;
  readonly showToast: Toast;
  /** Switches the display to the sign-in card (`user = null`). */
  readonly showSignedOut: () => void;
  /** 403 `must_change_password`: shows the change card; true when the state just changed (a toast is due). */
  readonly showPasswordChange: () => boolean;
}

/** An end seen by any client (401, SSE, password 403): one toast per session, display detached; returns `handleSessionExpired` (SSE, WebSocket, XHR). */
export function attachSessionDisplay(dep: DisplayDeps): { handleSessionExpired(): void } {
  dep.session.onChange((state, previous) => {
    if (previous.status !== "signed_in") return;
    if (state.status === "signed_out" && state.reason === "expired") {
      dep.showToast(t("auth:session.expired_toast"), "warning", { duration: 12000 });
      dep.showSignedOut();
    } else if (state.status === "password_change_required") {
      if (dep.showPasswordChange()) dep.showToast(t("auth:session.password_change_toast"), "warning");
      dep.showSignedOut();
    }
  });
  return {
    handleSessionExpired(): void {
      dep.session.end("expired");
      dep.showSignedOut();
    },
  };
}

/** Captures the current session: the returned check holds while the generation is the same and an account is signed in; without a session (tests, isolated use) it always holds. */
export function captureSession(session: SessionManager | null | undefined): () => boolean {
  if (!session) return () => true;
  const generation = session.generation;
  return () => session.isCurrent(generation) && session.account !== null;
}

/** Calls `fn` at each change of session generation (logout, another account, expiry), until the current effect scope ends; without a session, never. */
export function onGenerationChange(session: SessionManager | null | undefined, fn: () => void): void {
  if (!session) return;
  const stop = session.onChange((state, previous) => {
    if (state.generation !== previous.generation) fn();
  });
  if (getCurrentScope()) onScopeDispose(stop);
}
