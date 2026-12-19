// SPDX-License-Identifier: MIT
/** apps/frontend/src/utils/layers.ts — menus and panels open over a page: a stack closed from the top by Escape. */
import { onScopeDispose, watch } from "vue";

const layers = new Set<() => void>();

/** Escape of the global cascade: closes the top layer; false if there is none. */
export function closeOpenLayer(): boolean {
  const top = [...layers].at(-1);
  top?.();
  return !!top;
}

/** Keeps `close` in the stack while `open` is true. */
export function useLayer(open: () => boolean, close: () => void): void {
  watch(open, (on) => void (on ? layers.add(close) : layers.delete(close)), {
    immediate: true,
    flush: "sync",
  });
  onScopeDispose(() => layers.delete(close));
}
