// SPDX-License-Identifier: MIT
/** apps/frontend/src/platform/deferred.ts — build chunks loaded on demand: one import shared by preload and open, retry after a network drop, reload when an update removed the chunk. */

import { log } from "./log";

const RELOAD_STORAGE_KEY = "elpis:rechargement-version";
const RELOAD_GAP_MS = 60_000;

/** Imports once (concurrent calls share it); a failure clears the memo so the next call retries. */
export function memoizeImport<T>(loader: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | null = null;
  return () =>
    (pending ??= loader().catch((err: unknown) => {
      pending = null;
      throw err;
    }));
}

/** True if the page the server serves no longer lists this page's modules: the application was updated. */
export async function isVersionReplaced(): Promise<boolean> {
  const modules = [...document.querySelectorAll<HTMLScriptElement>('script[type="module"][src]')].map((s) =>
    new URL(s.src, location.href).pathname.split("/").pop(),
  );
  if (!modules.length) return false;
  try {
    const r = await fetch(location.pathname + location.search, {
      cache: "no-store",
      credentials: "same-origin",
    });
    if (!r.ok) return false;
    const html = await r.text();
    return modules.some((m) => !!m && !html.includes(m));
  } catch (err) {
    log.debug("[deferred] version check failed", err);
    return false;
  }
}

/** Reloads the page at most once a minute (two servers on different versions cannot make it loop); true if it reloads. */
export function reloadPage(): boolean {
  try {
    if (Date.now() - Number(sessionStorage.getItem(RELOAD_STORAGE_KEY) || 0) < RELOAD_GAP_MS) return false;
    sessionStorage.setItem(RELOAD_STORAGE_KEY, String(Date.now()));
  } catch (err) {
    log.debug("[deferred] reload guard not stored", err);
  }
  location.reload();
  return true;
}

interface ChunkCallbacks<K extends string> {
  /** The chunk is there: the caller can mount it. */
  loaded(k: K): void;
  /** Network drop during an open the user asked for. */
  failed(k: K, retry: () => void): void;
  /** True if an automatic reload loses nothing (no input, no answer in progress). */
  canReload(): boolean;
  /** Application update when the page cannot reload by itself: the user reloads. */
  updated(reload: () => void): void;
}

/** Named chunks: silent preload; an open the user asked for reloads the page after an update (or offers it when there is input or an answer in progress), otherwise reports the drop. */
export function createChunks<I extends Record<string, () => Promise<unknown>>>(
  importers: I,
  callbacks: ChunkCallbacks<Extract<keyof I, string>>,
) {
  type K = Extract<keyof I, string>;
  const load = {} as { [C in K]: I[C] };
  for (const [k, loader] of Object.entries(importers)) load[k as K] = memoizeImport(loader) as I[K];
  const loaded = new Set<K>();
  const opening = new Set<K>();
  const markLoaded = (k: K): void => {
    loaded.add(k);
    callbacks.loaded(k);
  };
  const preload = (k: K): Promise<void> => load[k]().then(() => markLoaded(k));
  async function open(k: K): Promise<void> {
    if (loaded.has(k) || opening.has(k)) return;
    opening.add(k);
    try {
      await load[k]();
      markLoaded(k);
    } catch (err) {
      log.warn(`[deferred] chunk ${String(k)} failed to load`, err);
      const replaced = await isVersionReplaced();
      if (replaced && !callbacks.canReload()) callbacks.updated(() => location.reload());
      else if (!(replaced && reloadPage())) callbacks.failed(k, () => void open(k));
    } finally {
      opening.delete(k);
    }
  }
  return { load, preload, open };
}
