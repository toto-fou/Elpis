// SPDX-License-Identifier: MIT
/** apps/frontend/src/app/page.ts — page flags set by the entry before mounting: console only, address of the other process (split mode). */

import { log } from "../platform/log";

declare global {
  interface Window {
    __ADMIN_ONLY_MODE__?: unknown;
    __ADMIN_APP_URL__?: unknown;
    __MAIN_APP_URL__?: unknown;
    __APP_MODE__?: unknown;
  }
}

/** Chat page: the admin console is deduced from the paired port (8001 → 8002), otherwise left to `/api/public-config`. */
export function installChatPage(): void {
  try {
    const u = new URL(window.location.href);
    if (u.port === "8001") window.__ADMIN_APP_URL__ = `${u.protocol}//${u.hostname}:8002/admin`;
  } catch (err) {
    log.debug("[app] page URL unreadable, no admin address assumed", err);
  }
}

/** Console only: the "Leave" button goes back to the chat (8002 → 8001, standard port → origin, otherwise the host without port). */
export function installConsolePage(): void {
  window.__ADMIN_ONLY_MODE__ = true;
  try {
    const u = new URL(window.location.href);
    if (u.port === "8002") window.__MAIN_APP_URL__ = `${u.protocol}//${u.hostname}:8001/`;
    else if (u.port === "" || u.port === "80" || u.port === "443") window.__MAIN_APP_URL__ = `${u.origin}/`;
    else window.__MAIN_APP_URL__ = `${u.protocol}//${u.hostname}/`;
  } catch (err) {
    log.debug("[app] page URL unreadable, main address defaults to root", err);
    window.__MAIN_APP_URL__ = "/";
  }
}

/** True on the separate admin console (admin.html). */
export function isConsolePage(): boolean {
  return !!window.__ADMIN_ONLY_MODE__;
}
