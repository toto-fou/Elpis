// SPDX-License-Identifier: MIT
/** packages/commun/test/errors.test.ts — isErrno and bestEffort. */
import { afterEach, describe, expect, it, vi } from "vitest";

import { bestEffort, isErrno } from "../src/errors";
import { brancherJournal } from "../src/journal";

const debug = vi.fn();
const warn = vi.fn();
brancherJournal(() => ({ debug, info: vi.fn(), warn, error: vi.fn() }));

afterEach(() => {
  debug.mockClear();
  warn.mockClear();
});

describe("isErrno", () => {
  it("matches the code only", () => {
    expect(isErrno(Object.assign(new Error("x"), { code: "ENOENT" }), "ENOENT")).toBe(true);
    expect(isErrno(Object.assign(new Error("x"), { code: "EACCES" }), "ENOENT")).toBe(false);
  });
  it("rejects non-objects", () => {
    expect(isErrno(null, "ENOENT")).toBe(false);
    expect(isErrno("ENOENT", "ENOENT")).toBe(false);
    expect(isErrno({}, "ENOENT")).toBe(false);
  });
});

describe("bestEffort", () => {
  it("returns the value of a sync function", () => {
    expect(bestEffort("sync", () => 3)).toBe(3);
    expect(warn).not.toHaveBeenCalled();
  });
  it("returns the value of an async function", async () => {
    await expect(bestEffort("async", async () => "ok")).resolves.toBe("ok");
  });
  it("warns and returns undefined on a sync failure", () => {
    expect(
      bestEffort("sync", () => {
        throw new Error("boom");
      }),
    ).toBeUndefined();
    expect(warn).toHaveBeenCalledWith("sync:", "boom");
  });
  it("warns and returns undefined on an async failure", async () => {
    await expect(bestEffort("async", () => Promise.reject(new Error("late")))).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith("async:", "late");
  });
  it("logs debug when the failure is expected", () => {
    const enoent = Object.assign(new Error("gone"), { code: "ENOENT" });
    bestEffort(
      "rm",
      (): void => {
        throw enoent;
      },
      (e) => isErrno(e, "ENOENT"),
    );
    expect(debug).toHaveBeenCalledWith("rm:", "gone");
    expect(warn).not.toHaveBeenCalled();
  });
});
