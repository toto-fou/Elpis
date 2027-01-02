// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/press-twice.ts — confirmation in place: the first press on a button arms it for a few seconds, the second acts. */
import { onScopeDispose, ref } from "vue";

import { CONFIRM_GUARD_MS } from "../secrets/manager";

const ARMED_MS = 4000;

export function usePressTwice() {
  /** Button waiting for its second press. */
  const armed = ref("");
  let at = 0;
  let timer: ReturnType<typeof globalThis.setTimeout> | undefined;
  onScopeDispose(() => globalThis.clearTimeout(timer));

  function press(button: string, act: () => void): void {
    const again = armed.value === button;
    if (again && Date.now() - at < CONFIRM_GUARD_MS) return;
    globalThis.clearTimeout(timer);
    armed.value = again ? "" : button;
    if (again) return act();
    at = Date.now();
    timer = globalThis.setTimeout(() => (armed.value = ""), ARMED_MS);
  }
  return { armed, press };
}
