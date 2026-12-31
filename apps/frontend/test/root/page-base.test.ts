// SPDX-License-Identifier: MIT
/** apps/frontend/test/root/page-base.test.ts — what leaves the screen with the account. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { createPageBase } from "../../src/app/root/page-base";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("a toast that follows an action of the account leaves with it, as if its time had come; the others stay", () => {
  const { chrome, closeOverlays } = createPageBase(() => undefined);
  const onExpire = vi.fn();
  chrome.showToast("Redémarrage…", "info", { key: "restart", duration: 60_000, onExpire });
  chrome.showToast("Session expirée", "warning");
  closeOverlays();
  expect(chrome.toasts.value.map((x) => x.message)).toEqual(["Session expirée"]);
  expect(onExpire).toHaveBeenCalledTimes(1);
});
