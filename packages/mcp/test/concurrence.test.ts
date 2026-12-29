// SPDX-License-Identifier: MIT
/** packages/mcp/test/concurrence.test.ts — a call against the Stop of its caller. */
import { expect, it } from "vitest";

import { course } from "../src";

it("the result, the failure, or the reason of the Stop; the abandoned call fails in silence", async () => {
  expect(await course(Promise.resolve(1), undefined)).toBe(1);
  const ctl = new AbortController();
  await expect(course(Promise.reject(new Error("x")), ctl.signal)).rejects.toThrow("x");
  const slow = new Promise((_, r) => setTimeout(() => r(new Error("late")), 5));
  const p = course(slow, ctl.signal);
  ctl.abort("stop");
  await expect(p).rejects.toBe("stop");
  await new Promise((r) => setTimeout(r, 10));
  await expect(course(Promise.resolve(2), AbortSignal.abort("already"))).rejects.toBe("already");
});
