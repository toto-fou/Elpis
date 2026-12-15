// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/composer/server-list.ts — list read from the server for the composer menus (skills, prompts, templates): kept 30 s, expired by the Settings change event. */
import { getCurrentScope, onScopeDispose, ref } from "vue";
import type { Ref } from "vue";
import { log } from "../../../platform/log";
import { captureSession, onGenerationChange } from "../../auth/session-guard";
import type { SessionManager } from "../../auth/session";

const CACHE_MS = 30000;

interface ServerList<T> {
  /** Last list read, `null` while no read has been tried: the menus show it as is. */
  readonly items: Ref<T[] | null>;
  /** Rereads the list if older than 30 s or expired; `read` returns `null` for a failure (list kept, empty if unknown). */
  load(force?: boolean): Promise<T[]>;
}

export function serverList<T>(
  event: string,
  read: () => Promise<T[] | null>,
  onFailure?: () => void,
  /** Session the list belongs to: a change drops it; an answer landing after the session ended is neither stored nor announced. */
  session?: SessionManager,
): ServerList<T> {
  const items = ref<T[] | null>(null) as Ref<T[] | null>;
  let readAt = 0;
  let inFlight: Promise<T[]> | null = null;
  let reported = false;
  const expire = (): void => {
    readAt = 0;
  };
  globalThis.addEventListener?.(event, expire);
  if (getCurrentScope()) onScopeDispose(() => globalThis.removeEventListener?.(event, expire));
  // A list read for a former session is neither shown nor reused.
  onGenerationChange(session, () => {
    items.value = null;
    readAt = 0;
    inFlight = null;
    reported = false;
  });

  async function reread(): Promise<T[]> {
    let list: T[] | null = null;
    const sessionActive = captureSession(session);
    try {
      list = await read();
    } catch (err) {
      log.warn(`[chat] server list "${event}" failed`, err);
    }
    if (!sessionActive()) return items.value ?? [];
    if (list) {
      readAt = Date.now();
      reported = false;
    } else if (!reported) {
      reported = true;
      onFailure?.();
    }
    items.value = list ?? items.value ?? [];
    return items.value;
  }

  function load(force?: boolean): Promise<T[]> {
    if (!force && readAt && Date.now() - readAt < CACHE_MS) return Promise.resolve(items.value ?? []);
    if (inFlight) return inFlight;
    const pending = reread().finally(() => {
      if (inFlight === pending) inFlight = null;
    });
    inFlight = pending;
    return pending;
  }

  return { items, load };
}
