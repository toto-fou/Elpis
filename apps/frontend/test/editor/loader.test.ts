// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/loader.test.ts — chargeur de Monaco : import unique, nouvel essai après un échec. */
import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ installs: 0, failures: 0 }));

vi.mock("../../src/features/editor/monaco", () => ({
  installMonaco: () => {
    if (state.failures > 0) {
      state.failures--;
      throw new Error("chunk indisponible");
    }
    state.installs++;
    return { editor: {} };
  },
}));

const { loadMonaco } = await import("../../src/features/editor/loader");

describe("chargeur de Monaco", () => {
  it("purge la mémoïsation après un échec puis importe une seule fois", async () => {
    state.failures = 1;
    await expect(loadMonaco()).rejects.toThrow("chunk indisponible");
    const [a, b] = await Promise.all([loadMonaco(), loadMonaco()]);
    expect(a).toBe(b);
    await loadMonaco();
    expect(state.installs).toBe(1);
  });
});
