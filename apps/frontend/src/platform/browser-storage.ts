// SPDX-License-Identifier: MIT
/** apps/frontend/src/platform/browser-storage.ts — texts kept by this browser; a closed or full storage loses them without stopping the page. */
import { log } from "./log";

/** The text kept under a key; null when there is none or when the storage is closed. */
export function readLocal(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch (err) {
    log.debug(`[storage] ${key} unreadable:`, err);
    return null;
  }
}

/** Keeps a text under a key; null forgets it. */
export function writeLocal(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch (err) {
    log.debug(`[storage] ${key} not stored:`, err);
  }
}
