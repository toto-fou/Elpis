// SPDX-License-Identifier: MIT
/** packages/common/test/bounded-map.test.ts — the oldest entry leaves first, a long key is not kept. */
import { expect, it } from "vitest";

import { setBounded } from "../src";

it("keeps the latest entries and no long key", () => {
  const m = new Map<string, number>();
  for (const [i, k] of ["a", "b", "a", "c"].entries()) setBounded(m, k, i, 2);
  setBounded(m, "x".repeat(1001), 9, 2);
  expect([...m]).toEqual([
    ["a", 2],
    ["c", 3],
  ]);
});
