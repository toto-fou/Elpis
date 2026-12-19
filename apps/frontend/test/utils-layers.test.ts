// SPDX-License-Identifier: MIT
/** apps/frontend/test/utils-layers.test.ts — open menus and panels: Escape closes the top one, otherwise the cascade goes on. */
import { effectScope, ref } from "vue";
import { describe, expect, it, vi } from "vitest";

import { closeOpenLayer, useLayer } from "../src/utils/layers";

describe("layers", () => {
  it("nothing open: the cascade goes on", () => {
    expect(closeOpenLayer()).toBe(false);
  });

  it("closes the top layer first; once closed or unmounted, a layer is out of the stack", () => {
    const below = ref(true);
    const above = ref(false);
    const closeBelow = vi.fn(() => void (below.value = false));
    const closeAbove = vi.fn(() => void (above.value = false));
    const scope = effectScope();
    scope.run(() => {
      useLayer(() => below.value, closeBelow);
      useLayer(() => above.value, closeAbove);
    });
    above.value = true;
    expect(closeOpenLayer()).toBe(true);
    expect([closeAbove.mock.calls.length, closeBelow.mock.calls.length]).toEqual([1, 0]);
    expect(closeOpenLayer()).toBe(true);
    expect(closeBelow).toHaveBeenCalledOnce();
    expect(closeOpenLayer()).toBe(false);
    below.value = true;
    scope.stop();
    expect(closeOpenLayer()).toBe(false);
  });
});
