// SPDX-License-Identifier: MIT
/** apps/frontend/test/platform/phrase-pool.test.ts — a phrase pool draws among its keys, never the last one twice in a row, each pool with its own memory. */
import { describe, expect, it } from "vitest";

import { createPhrasePool } from "../../src/platform/phrase-pool";

const KEYS = ["chat:core.waiting.p01", "chat:core.waiting.p02", "chat:core.waiting.p03"] as const;

describe("phrase pool", () => {
  it("never draws the same key twice in a row, whatever the random value", () => {
    const pool = createPhrasePool(
      KEYS,
      (
        (r) => () =>
          r.shift() ?? 0
      )([0, 0, 0.99, 0.99, 0.5, 0, 0.999]),
    );
    let prev = pool.draw();
    for (let k = 0; k < 6; k++) {
      const next = pool.draw();
      expect(KEYS).toContain(next);
      expect(next).not.toBe(prev);
      prev = next;
    }
  });

  it("each pool remembers only its own last draw; one phrase repeats; none is refused", () => {
    const a = createPhrasePool(KEYS, () => 0);
    const b = createPhrasePool(KEYS, () => 0);
    expect(a.draw()).toBe(KEYS[0]);
    expect(b.draw()).toBe(KEYS[0]);
    const one = createPhrasePool([KEYS[1]]);
    expect([one.draw(), one.draw()]).toEqual([KEYS[1], KEYS[1]]);
    expect(() => createPhrasePool([])).toThrow();
  });
});
