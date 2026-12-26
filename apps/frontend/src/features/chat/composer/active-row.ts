// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/composer/active-row.ts — keeps the active row of a suggestion list ("@", "/") visible by scrolling only the list, never the page. */
import { nextTick, watch } from "vue";
import type { ShallowRef } from "vue";

export function trackActiveRow(
  list: Readonly<ShallowRef<HTMLElement | null>>,
  index: () => number,
  selector: string,
  typed?: () => unknown,
): void {
  // The list too: another one may open on the same index; as a getter, or every change of the menu would scroll.
  watch([index, () => list.value, () => typed?.()], async ([i]) => {
    await nextTick();
    const el = list.value;
    const row = el?.querySelectorAll<HTMLElement>(selector)[i];
    if (!el || !row) return;
    // Measured in the visible area of the list (offsetTop counted the menu header); the first row scrolls back to the top, as on open.
    const frame = el.getBoundingClientRect().top + el.clientTop;
    const r = row.getBoundingClientRect();
    if (i === 0) el.scrollTop = 0;
    else if (r.bottom - frame > el.clientHeight) el.scrollTop += r.bottom - frame - el.clientHeight;
    else if (r.top < frame) el.scrollTop -= frame - r.top;
  });
}
