// SPDX-License-Identifier: MIT
/** packages/common/test/read-items.test.ts — readEach and readOne: what reads is kept in order, what does not is left out with one throttled warning naming where, the position and the issue paths, never a value. */
import { afterEach, describe, expect, it, vi } from "vitest";

import { resetWarnThrottle } from "../src/errors";
import { brancherJournal } from "../src/journal";
import { readEach, readOne } from "../src/read-items";

const warn = vi.fn();
brancherJournal(() => ({ debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() }));

afterEach(() => {
  warn.mockClear();
  resetWarnThrottle();
});

type Parse<T> = { success: true; data: T } | { success: false; error: { issues: { path: PropertyKey[] }[] } };

/** A schema double: a number reads as itself; an object fails at each of its keys; anything else fails at the root. */
const numbers = {
  safeParse(value: unknown): Parse<number> {
    if (typeof value === "number") return { success: true, data: value };
    if (typeof value === "object" && value !== null)
      return { success: false, error: { issues: Reflect.ownKeys(value).map((k) => ({ path: ["row", k] })) } };
    return { success: false, error: { issues: [{ path: [] }] } };
  },
};

const lines = (): string[] => warn.mock.calls.map((c) => String(c[0]));

describe("readEach", () => {
  it("keeps the items that read, in order, and leaves out each other one", () => {
    expect(readEach(numbers, [1, "secret-text", 2, { a: 1 }, 3], "[test] item")).toEqual([1, 2, 3]);
  });

  it("reads any iterable, an empty one gives nothing", () => {
    function* items(): Generator<unknown> {
      yield 4;
      yield "x";
      yield 5;
    }
    expect(readEach(numbers, items(), "[test] item")).toEqual([4, 5]);
    expect(readEach(numbers, [], "[test] item")).toEqual([]);
  });

  it("warns with the label, the position and the issue paths, never the value", () => {
    readEach(numbers, [1, "secret-text"], "[test] row");
    expect(lines()).toEqual(["[test] row: Error: item 1 skipped, unreadable at (root)"]);
  });

  it("names each path once, the first five, then how many more; symbol keys and indexes are named too", () => {
    const row = { a: 1, b: 1, c: 1, d: 1, e: 1, f: 1, g: 1, [Symbol("s")]: 1 };
    readEach(numbers, [row], "[test] row");
    expect(lines()).toEqual([
      "[test] row: Error: item 0 skipped, unreadable at row.a, row.b, row.c, row.d, row.e, +3 more",
    ]);
    warn.mockClear();
    resetWarnThrottle();
    const twice = {
      safeParse: (): Parse<never> => ({
        success: false,
        error: { issues: [{ path: [Symbol("s"), 0] }, { path: [Symbol("s"), 0] }] },
      }),
    };
    readEach(twice, [1], "[test] row");
    expect(lines()).toEqual(["[test] row: Error: item 0 skipped, unreadable at Symbol(s).0"]);
  });

  it("warns once a minute per label: the next unreadable items of the same site are counted, not logged", () => {
    readEach(numbers, ["a", "b", "c"], "[test] row");
    readEach(numbers, ["d"], "[test] other row");
    expect(lines()).toEqual([
      "[test] row: Error: item 0 skipped, unreadable at (root)",
      "[test] other row: Error: item 0 skipped, unreadable at (root)",
    ]);
  });
});

describe("readOne", () => {
  it("gives the value the schema reads, or null with one warning naming the issue paths", () => {
    expect(readOne(numbers, 7, "[test] reply")).toBe(7);
    expect(warn).not.toHaveBeenCalled();
    expect(readOne(numbers, { token: "secret-text" }, "[test] reply")).toBeNull();
    expect(readOne(numbers, undefined, "[test] value")).toBeNull();
    expect(lines()).toEqual([
      "[test] reply: Error: skipped, unreadable at row.token",
      "[test] value: Error: skipped, unreadable at (root)",
    ]);
  });
});

describe("the journal of a call site", () => {
  it("both readers warn to the logger they are given, not to the best-effort journal", () => {
    const own = vi.fn();
    expect(readEach(numbers, [1, "x"], "[test] own row", { warn: own })).toEqual([1]);
    expect(readOne(numbers, "x", "[test] own value", { warn: own })).toBeNull();
    expect(own.mock.calls.map((c) => String(c[0]))).toEqual([
      "[test] own row: Error: item 1 skipped, unreadable at (root)",
      "[test] own value: Error: skipped, unreadable at (root)",
    ]);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("what readEach accepts", () => {
  it("a list or any iterable object, never a text (it would be read character by character)", () => {
    // @ts-expect-error a text is iterable but is not a list of items
    readEach(numbers, "12", "[test] text");
    expect(readEach(numbers, new Set([1, 2]), "[test] set")).toEqual([1, 2]);
  });
});
