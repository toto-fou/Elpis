// SPDX-License-Identifier: MIT
/** apps/frontend/src/app/root/page-base.ts — what the chat page and the console share: account, session and HTTP client, toasts, announcer, dialog, restart banner, and what an ended session must not leave on screen. */
import { ref } from "vue";
import type { Ref } from "vue";

import { SessionManager } from "../../features/auth/session";
import type { SessionAccount } from "../../features/auth/session";
import { attachSessionDisplay } from "../../features/auth/session-guard";
import { closeDiagramZooms } from "../../features/chat/render/diagram-zoom";
import { HttpClient } from "../../platform/http/client";
import { log } from "../../platform/log";
import { createAnnouncer, createModal, createToasts } from "./chrome";

/** Signed-in account as the page reads it (session account and server fields). */
export type PageUser = SessionAccount & Record<string, unknown>;

/** Runs one step of a sign-out: its failure is reported and the next ones still run. */
export function attempt(step: () => unknown): void {
  try {
    void step();
  } catch (err) {
    log.warn("[app] session lifecycle step failed", err);
  }
}

/** `passwordCard`: whether the forced password change is on screen, read when the server asks for it. */
export function createPageBase(passwordCard: () => Ref<boolean> | undefined) {
  const user = ref<PageUser | null>(null);
  const systemAlert = ref("");
  const toasts = createToasts();
  const announcer = createAnnouncer();
  const modal = createModal();
  const session = new SessionManager();
  const http = new HttpClient(session);
  const { handleSessionExpired } = attachSessionDisplay({
    session,
    showToast: toasts.showToast,
    showSignedOut() {
      user.value = null;
    },
    showPasswordChange() {
      const card = passwordCard();
      if (!card || card.value) return false;
      card.value = true;
      return true;
    },
  });

  /** Closes what would be painted over the sign-in card: the dialog, answered "no", and the zoomed diagrams. */
  function closeOverlays(): void {
    const dialog = modal.modalState.value;
    if (dialog.isOpen) {
      attempt(() => dialog.resolve?.(false));
      dialog.isOpen = false;
    }
    attempt(closeDiagramZooms);
  }

  return {
    user,
    session,
    http,
    handleSessionExpired,
    closeOverlays,
    /** Common layer: what `AppChrome` reads and what the modules call. */
    chrome: { systemAlert, ...toasts, ...announcer, ...modal },
  };
}
