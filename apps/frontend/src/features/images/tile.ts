// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/images/tile.ts — timer of a running tile: elapsed time read from the server on state changes, ticking each second. */
import { computed, onBeforeUnmount, ref, watch } from "vue";
import type { ComputedRef } from "vue";

import type { ImageProgress } from "./formats";

export function tileTimer(
  progress: () => ImageProgress | null | undefined,
  inError: () => boolean,
): ComputedRef<number> {
  const now = ref(Date.now());
  let base = { at: Date.now(), s: 0 };
  let clock: number | null = null;

  function stopClock(): void {
    if (clock) {
      window.clearInterval(clock);
      clock = null;
    }
  }

  watch(
    () => [progress() ? progress()?.elapsed_s : null, !!progress() && !inError()] as const,
    ([s, active]) => {
      base = { at: Date.now(), s: Number(s) || 0 };
      now.value = Date.now();
      if (active && !clock) {
        clock = window.setInterval(() => {
          now.value = Date.now();
        }, 1000);
      }
      if (!active) stopClock();
    },
    { immediate: true },
  );
  onBeforeUnmount(stopClock);
  return computed(() => base.s + Math.max(0, Math.round((now.value - base.at) / 1000)));
}
