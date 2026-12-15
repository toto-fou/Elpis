// SPDX-License-Identifier: MIT
/** apps/frontend/src/utils/safe-url.ts — guard for URLs coming from data before a link or a navigation: http(s) only (no `javascript:`, no `data:`, no unknown scheme). */
import { log } from "../platform/log";

/** True if the value, resolved against the page (or `base`), is an http or https URL. */
export function isHttpUrl(value: unknown, base?: string): boolean {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    const u = new URL(value.trim(), base ?? window.location.href);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch (err) {
    log.debug("[url] unparsable URL rejected", err);
    return false;
  }
}
