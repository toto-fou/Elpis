// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/page/width.ts — observed width of a mounted element: true under a threshold (narrow composer). */
import { onBeforeUnmount, onMounted, ref } from "vue";
import type { Ref, ShallowRef } from "vue";

export function trackNarrow(el: Readonly<ShallowRef<HTMLElement | null>>, threshold: number): Ref<boolean> {
  const narrow = ref(false);
  let observer: ResizeObserver | null = null;
  onMounted(() => {
    const target = el.value;
    if (!target || typeof ResizeObserver === "undefined") return;
    observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? target.clientWidth;
      narrow.value = width > 0 && width < threshold;
    });
    observer.observe(target);
  });
  onBeforeUnmount(() => observer?.disconnect());
  return narrow;
}
