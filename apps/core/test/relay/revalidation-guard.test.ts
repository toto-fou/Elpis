// SPDX-License-Identifier: MIT
/** apps/core/test/relay/revalidation-guard.test.ts — a stream's session check tolerates transient failures a few periods, then closes. */
import { describe, expect, it, vi } from "vitest";

import { brancherJournal } from "@elpis/common";

import { guardRevalidation, isTransient, MAX_CONSECUTIVE_FAILURES } from "../../src/relay/revalidation-guard";

const error = vi.fn();
brancherJournal(() => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error }));

const busy = Object.assign(new Error("locked"), { code: "SQLITE_BUSY" });

describe("guardRevalidation", () => {
  it("passes the answer through", async () => {
    expect(await guardRevalidation(() => Promise.resolve(true))()).toBe(true);
    expect(await guardRevalidation(() => Promise.resolve(false))()).toBe(false);
  });
  it("tolerates transient failures, closes at the limit, and logs each at error level", async () => {
    error.mockClear();
    const garde = guardRevalidation(() => Promise.reject(busy));
    for (let i = 1; i < MAX_CONSECUTIVE_FAILURES; i++) expect(await garde()).toBe(true);
    expect(await garde()).toBe(false);
    expect(error).toHaveBeenCalledTimes(MAX_CONSECUTIVE_FAILURES);
    expect(error).toHaveBeenLastCalledWith(expect.stringContaining("stream closed"));
  });
  it("a success resets the count", async () => {
    const reponses: (() => Promise<boolean>)[] = [
      () => Promise.reject(busy),
      () => Promise.reject(busy),
      () => Promise.resolve(true),
      () => Promise.reject(busy),
      () => Promise.reject(busy),
    ];
    const garde = guardRevalidation(() => reponses.shift()!());
    for (let i = 0; i < 5; i++) expect(await garde()).toBe(true);
  });
  it("closes at once on a non-transient failure", async () => {
    expect(await guardRevalidation(() => Promise.reject(new Error("no such table")))()).toBe(false);
    expect(isTransient(new Error("x"))).toBe(false);
  });
});
