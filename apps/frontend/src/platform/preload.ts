// SPDX-License-Identifier: MIT
/** apps/frontend/src/platform/preload.ts — preload on intent: hovering, focusing or pressing an element `[data-precharge="key …"]` runs each key's preloader once. */

import { isBusy } from "./idle";

const preloaders = new Map<string, () => unknown>();
const started = new Set<string>();

/** Registers the preloader of a key. */
export function registerPreloader(key: string, f: () => unknown): void {
  preloaders.set(key, f);
}

/** Runs a key's preloader once, never during a stream; a failure leaves it runnable again. */
export function preload(key: string): void {
  const f = preloaders.get(key);
  if (!f || started.has(key) || isBusy()) return;
  started.add(key);
  void Promise.resolve()
    .then(f)
    .catch(() => started.delete(key));
}

function onIntent(e: Event): void {
  const target = e.target instanceof Element ? e.target.closest("[data-precharge]") : null;
  for (const key of target?.getAttribute("data-precharge")?.split(/\s+/) ?? []) preload(key);
}

const INTENT_EVENTS = ["pointerover", "focusin", "pointerdown"] as const;

/** Listens for intent on the whole document; returns the function that removes the listeners. */
export function listenForIntent(): () => void {
  for (const type of INTENT_EVENTS)
    document.addEventListener(type, onIntent, { capture: true, passive: true });
  return () => {
    for (const type of INTENT_EVENTS) document.removeEventListener(type, onIntent, { capture: true });
  };
}
