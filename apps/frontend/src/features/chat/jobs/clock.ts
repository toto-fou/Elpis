// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/jobs/clock.ts — one-second clock (epoch seconds at server time, like job timestamps) that only ticks while the panel is open. */
import { onBeforeUnmount, ref, watch } from "vue";
import type { Ref } from "vue";

import { serverNowSeconds } from "../../../platform/clock";

export function useClock(active: () => boolean): Ref<number> {
  const now = ref(serverNowSeconds());
  let timer: ReturnType<typeof setInterval> | null = null;
  const stop = (): void => {
    if (timer) clearInterval(timer);
    timer = null;
  };
  watch(
    active,
    (value) => {
      stop();
      if (!value) return;
      now.value = serverNowSeconds();
      timer = setInterval(() => {
        now.value = serverNowSeconds();
      }, 1000);
    },
    { immediate: true },
  );
  onBeforeUnmount(stop);
  return now;
}
