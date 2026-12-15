// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/page/element.ts — publishes a template ref's element to the legacy parent (scroll, focus, measures), then null on unmount. */
import { onBeforeUnmount, watch } from "vue";
import type { ShallowRef } from "vue";

export function publishElement<T extends Element>(
  target: Readonly<ShallowRef<T | null>>,
  publish: (el: T | null) => void,
): void {
  watch(target, (el) => publish(el), { flush: "sync" });
  onBeforeUnmount(() => publish(null));
}
