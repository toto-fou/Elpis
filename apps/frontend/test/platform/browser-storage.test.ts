// SPDX-License-Identifier: MIT
/** apps/frontend/test/platform/browser-storage.test.ts — a text is kept, read again and forgotten; a closed storage gives null and never throws. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { readLocal, writeLocal } from "../../src/platform/browser-storage";

describe("browser storage", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it("keeps a text, an empty one included, and forgets it on null", () => {
    expect(readLocal("k")).toBeNull();
    writeLocal("k", "v");
    expect(readLocal("k")).toBe("v");
    writeLocal("k", "");
    expect(readLocal("k")).toBe("");
    writeLocal("k", null);
    expect(localStorage.length).toBe(0);
  });

  it("a closed storage neither reads nor throws", () => {
    const closed = () => {
      throw new Error("closed");
    };
    vi.stubGlobal("localStorage", { getItem: closed, setItem: closed, removeItem: closed });
    expect(readLocal("k")).toBeNull();
    expect(() => writeLocal("k", "v")).not.toThrow();
    expect(() => writeLocal("k", null)).not.toThrow();
  });
});
