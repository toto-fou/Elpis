// SPDX-License-Identifier: MIT
/** apps/core/test/llm/engine-policy-schema.test.ts — the `can_manage_models` column: stored forms and a seeded proof that no stored value widens the right. */
import "./environnement-fournisseurs";

import { describe, expect, it } from "vitest";

import { readManageFlag } from "../../src/llm/engine-policy-schema";

describe("can_manage_models column", () => {
  it("null inherits, booleans and numbers keep their truth, anything else refuses", () => {
    expect([null, undefined].map(readManageFlag)).toEqual([null, null]);
    expect([true, false, 0, 1, 2, -1, 0n, 5n].map(readManageFlag)).toEqual([
      true,
      false,
      false,
      true,
      true,
      true,
      false,
      true,
    ]);
    expect(
      ["0", "1", "", "yes", [], [1], {}, { a: 1 }, Number.NaN, Number.POSITIVE_INFINITY].map((v) =>
        readManageFlag(v),
      ),
    ).toEqual([false, false, false, false, false, false, false, false, false, false]);
  });

  it("seeded proof: a value that is neither a boolean nor a number never reads as allowed", () => {
    let seed = 0x1234abcd;
    const next = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const kinds: unknown[] = ["", "0", "1", "true", "x", [], [1], {}, { a: 1 }, () => 1, Symbol("s")];
    for (let i = 0; i < 10_000; i++) {
      const raw = kinds[Math.floor(next() * kinds.length)];
      expect(readManageFlag(raw), String(i)).toBe(false);
    }
  });
});
