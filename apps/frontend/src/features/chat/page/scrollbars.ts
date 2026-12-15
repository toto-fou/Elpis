// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/page/scrollbars.ts — discreet scrollbars: the scrolling area carries `.elpis-defile` for one second (CSS rules at the end of style.css). */
import { onBeforeUnmount, onMounted } from "vue";

// Class name kept as is: it is the CSS hook in style.css.
const CLASS_SCROLLING = "elpis-defile";
const DURATION_MS = 1000;

/** Listens to document scrolls (capture) while the component is mounted. */
export function trackScrolling(): void {
  const timers = new WeakMap<Element, ReturnType<typeof setTimeout>>();
  const onScroll = (e: Event): void => {
    const el = e.target;
    if (!(el instanceof Element)) return;
    el.classList.add(CLASS_SCROLLING);
    const before = timers.get(el);
    if (before) clearTimeout(before);
    timers.set(
      el,
      setTimeout(() => {
        el.classList.remove(CLASS_SCROLLING);
        timers.delete(el);
      }, DURATION_MS),
    );
  };
  onMounted(() => document.addEventListener("scroll", onScroll, { capture: true, passive: true }));
  onBeforeUnmount(() => document.removeEventListener("scroll", onScroll, { capture: true }));
}
