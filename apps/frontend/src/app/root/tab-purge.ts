// SPDX-License-Identifier: MIT
/** apps/frontend/src/app/root/tab-purge.ts — what a tab keeps of an account (resume snapshot of the chat, web previews), emptied at sign-out from either page. */
import { log } from "../../platform/log";

const SESSION_KEY = "elpis_chat_session";

export interface TabAccount {
  id?: unknown;
  user_id?: unknown;
  username?: unknown;
}

/** Key of an account's snapshot (another account in the same tab does not take it). */
export function sessionKey(u: TabAccount | null | undefined): string {
  const uid = (u && (u.id ?? u.user_id ?? u.username)) || "anon";
  return SESSION_KEY + ":" + String(uid as string);
}

/** Purges the outgoing account's snapshot, what its web previews keep, and the account-less historical key. */
export function purgeSession(account: TabAccount | null | undefined): void {
  try {
    sessionStorage.removeItem(sessionKey(account));
    // Written by `features/web-preview/wrapper.ts`.
    for (const key of Object.keys(sessionStorage))
      if (key.startsWith("elpis.webview.")) sessionStorage.removeItem(key);
  } catch (err) {
    log.debug("[app] tab session snapshot not purged", err);
  }
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch (err) {
    log.debug("[app] legacy tab session snapshot not purged", err);
  }
}
