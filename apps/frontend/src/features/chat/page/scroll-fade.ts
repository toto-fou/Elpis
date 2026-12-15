// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/page/scroll-fade.ts — top and bottom fade of a scrolling list: fade-top and fade-bottom classes by position (gradient mask of style.css). */
import type { ObjectDirective } from "vue";

/** Hooks the fade on `el` (scroll, size, content); returns the function that detaches it. */
export function scrollFade(el: HTMLElement): () => void {
  let frame: number | null = null;
  const apply = (): void => {
    frame = null;
    el.classList.toggle("fade-top", el.scrollTop > 6);
    el.classList.toggle("fade-bottom", el.scrollTop + el.clientHeight < el.scrollHeight - 6);
  };
  // At most one read per frame, never during a render: the position is read on the next frame.
  const schedule = (): void => {
    frame ??= requestAnimationFrame(apply);
  };
  el.addEventListener("scroll", schedule, { passive: true });
  const sizeObs = typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
  sizeObs?.observe(el);
  const contentObs = typeof MutationObserver !== "undefined" ? new MutationObserver(schedule) : null;
  contentObs?.observe(el, { childList: true, subtree: true });
  schedule();
  return () => {
    el.removeEventListener("scroll", schedule);
    sizeObs?.disconnect();
    contentObs?.disconnect();
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
  };
}

const detaches = new WeakMap<HTMLElement, () => void>();

/** `v-scroll-fade`: fade hooked once when the element mounts and detached on unmount, never re-hooked by a new render. */
export const vScrollFade: ObjectDirective<HTMLElement> = {
  mounted(el) {
    detaches.set(el, scrollFade(el));
  },
  beforeUnmount(el) {
    detaches.get(el)?.();
    detaches.delete(el);
  },
};
