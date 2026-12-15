// SPDX-License-Identifier: MIT
/** apps/frontend/test/terminal/xterm.test.ts — chargement de xterm à la demande et terminal possédé : non réactif, libéré une fois. */
import { describe, expect, it, vi } from "vitest";
import { isReactive, reactive } from "vue";

const released: string[] = [];

vi.mock("../../src/features/terminal/xterm-module", () => ({
  Terminal: class {
    addons: unknown[] = [];
    loadAddon(a: unknown): void {
      this.addons.push(a);
    }
    dispose(): void {
      released.push("term");
    }
  },
  FitAddon: class {
    fit(): void {}
  },
}));

describe("xterm", () => {
  it("création refusée avant chargement, puis terminal et ajustement non réactifs, libération idempotente", async () => {
    const { loadXterm, createTerminal } = await import("../../src/features/terminal/xterm");
    expect(() => createTerminal({})).toThrow(/not loaded/);
    const a = loadXterm();
    expect(loadXterm()).toBe(a);
    await a;
    const t = createTerminal({ fontSize: 13 });
    const state = reactive({ t: t.term });
    expect(isReactive(state.t)).toBe(false);
    expect((t.term as unknown as { addons: unknown[] }).addons).toEqual([t.fitAddon]);
    t.dispose();
    t.dispose();
    expect(released).toEqual(["term"]);
  });
});
