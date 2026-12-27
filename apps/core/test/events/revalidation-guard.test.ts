// SPDX-License-Identifier: MIT
/** apps/core/test/events/revalidation-guard.test.ts — a stream's session check tolerates transient failures a few periods, then closes. */
import { describe, expect, it, vi } from "vitest";

import { brancherJournal } from "@elpis/common";
import { ErreurOperation } from "@elpis/db";

import {
  guardRevalidation,
  isTransient,
  MAX_CONSECUTIVE_FAILURES,
} from "../../src/events/revalidation-guard";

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

describe("isTransient through the database error classes", () => {
  it("follows the cause chain of a wrapped SQLite busy error", () => {
    expect(isTransient(new ErreurOperation("database is locked", undefined, { cause: busy }))).toBe(true);
    expect(
      isTransient(
        new ErreurOperation("x", undefined, { cause: new ErreurOperation("y", undefined, { cause: busy }) }),
      ),
    ).toBe(true);
  });
  it("reads the PostgreSQL SQLSTATE and the cause of a lost connection", () => {
    for (const state of ["40001", "40P01", "55P03", "57P01", "08006"])
      expect(isTransient(new ErreurOperation("x", state)), state).toBe(true);
    expect(isTransient(new ErreurOperation("42P01", "42P01"))).toBe(false);
    const reset = Object.assign(new Error("reset"), { code: "ECONNRESET" });
    expect(isTransient(new ErreurOperation("lost", undefined, { cause: reset }))).toBe(true);
  });
  it("gives up on a cause chain deeper than the limit", () => {
    let e: Error = busy;
    for (let i = 0; i < 8; i++) e = new Error("wrap", { cause: e });
    expect(isTransient(e)).toBe(false);
  });
  it("logs under the label of the stream", async () => {
    error.mockClear();
    await guardRevalidation(() => Promise.reject(busy), "[events]")();
    expect(error).toHaveBeenCalledWith(expect.stringContaining("[events] session revalidation failed"));
  });
});
