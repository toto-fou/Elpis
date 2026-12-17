// SPDX-License-Identifier: MIT
/** apps/core/test/bureau/waits.test.ts — the staged waits on a fake agent: one vision pass per missed element, the screen settling time, primitives not installed. */
import { afterEach, describe, expect, it } from "vitest";

import {
  assignStableIds,
  checkExpect,
  installerPrimitivesBureau,
  installWaitClock,
  registerDesktopObservation,
  waitStable,
} from "../../src/bureau";
import type { PrimitivesBureau } from "../../src/bureau";

afterEach(() => {
  installerPrimitivesBureau(null);
  installWaitClock(null);
});

/** A fake agent: nothing ever shows up, the screen never moves. */
function frozenAgent(calls: string[]): PrimitivesBureau {
  return {
    grab: async () => ({ ok: true, sig: "aaaaaaaaaaaaaaaa" }),
    probeTree: async (u, t) => {
      calls.push(`probe ${t}`);
      registerDesktopObservation(u, t, assignStableIds(u, t, []));
      return { ok: true, elements: [] };
    },
    observe: async () => {
      calls.push("observe");
      return { ok: true, elements: [] };
    },
    readText: async () => ({ ok: true, text: "" }),
    waitWindow: async () => ({ ok: true, found: true }),
  };
}

function fakeClock(): void {
  const c = { t: 50.0 };
  installWaitClock({
    monotonic: () => c.t,
    sleep: async (s) => {
      c.t += s;
    },
  });
}

describe("staged waits", () => {
  it("a missing element gets one vision pass at each deadline; a still screen settles after the quiet time", async () => {
    const calls: string[] = [];
    installerPrimitivesBureau(frozenAgent(calls));
    fakeClock();
    for (let i = 0; i < 3; i++) {
      const [met, , detail] = await checkExpect("u", "vm-free", { kind: "element", query: "X" }, 1500);
      expect([met, detail]).toEqual([false, "element «X»"]);
    }
    expect(calls.filter((l) => l === "observe")).toHaveLength(3);
    expect(await waitStable("u", "vm-free", { timeoutMs: 5000 })).toBe(800);
  });

  it("primitives not installed: an explicit error", async () => {
    await expect(checkExpect("u", "vm-x", { kind: "element", query: "X" }, 1500)).rejects.toThrow(
      /primitives du bureau non installées/,
    );
  });
});
