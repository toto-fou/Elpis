// SPDX-License-Identifier: MIT
/** packages/common/test/parallel.test.ts — bounded work over a list: bound, order of the results, first failure. */
import { expect, it } from "vitest";

import { inParallel } from "../src";

it("runs at most `limit` items at once and returns the results in the order of the items", async () => {
  let running = 0;
  let most = 0;
  const results = await inParallel([5, 1, 4, 2, 3, 0], 4, async (n) => {
    most = Math.max(most, ++running);
    for (let i = 0; i < n; i++) await Promise.resolve();
    running--;
    return n * 10;
  });
  expect([results, most]).toEqual([[50, 10, 40, 20, 30, 0], 4]);
});

it("an empty list gives an empty list; a failure rejects the whole", async () => {
  expect(await inParallel([], 4, () => Promise.resolve(1))).toEqual([]);
  await expect(inParallel([1, 2], 1, () => Promise.reject(new Error("refused")))).rejects.toThrow("refused");
});
