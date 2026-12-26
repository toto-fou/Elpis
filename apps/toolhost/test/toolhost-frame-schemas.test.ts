// SPDX-License-Identifier: MIT
/** apps/toolhost/test/toolhost-frame-schemas.test.ts — the reader of the terminal page's control frames: the forms the page writes, what is refused, and arbitrary content that never throws nor changes. */
import { describe, expect, it } from "vitest";

import { lireTaille, parseControlFrame } from "../src/terminal/control-frame-schema";
import { arbitraryValue, seeded } from "./seeded";

describe("terminal control frames", () => {
  it("the frames the page sends, the verb in `op`", () => {
    expect(parseControlFrame({ op: "resize", rows: 24, cols: 80 })).toEqual({
      op: "resize",
      rows: 24,
      cols: 80,
    });
    expect(parseControlFrame({ op: "ping" })).toEqual({ op: "ping" });
    expect(parseControlFrame({ op: "ping", type: "resize" })).toEqual({ op: "ping" });
  });

  it("`type` is not read for a missing, null or empty `op` (no released page wrote it)", () => {
    for (const frame of [{ type: "ping" }, { op: null, type: "resize", rows: 4 }, { op: "", type: "ping" }])
      expect(parseControlFrame(frame), JSON.stringify(frame)).toBeNull();
  });

  it("a verb that is not text, an unknown verb or a size that is not an integer: no frame", () => {
    for (const frame of [
      { op: 0, type: "ping" },
      { op: [], type: "ping" },
      { op: false, type: "ping" },
      { op: "PING" },
      {},
      { op: "resize", rows: "12", cols: 3 },
      { op: "resize", rows: 1.9, cols: 3 },
      { op: "resize", rows: true, cols: 3 },
      { op: "resize", rows: null, cols: 3 },
      { op: "resize", rows: 1e300, cols: 3 },
    ])
      expect(parseControlFrame(frame), JSON.stringify(frame)).toBeNull();
  });

  it("the size asked for: at least 1 each, 24 × 80 when absent", () => {
    expect(lireTaille({})).toEqual([24, 80]);
    expect(lireTaille({ rows: 0, cols: -3 })).toEqual([1, 1]);
    expect(lireTaille({ rows: 30 })).toEqual([30, 80]);
  });
});

describe("proof", () => {
  it("arbitrary content never throws and is never modified", () => {
    const random = seeded(3021);
    for (let i = 0; i < 10_000; i++) {
      const value = arbitraryValue(random);
      const before = JSON.stringify(value);
      if (typeof value === "object" && value !== null && !Array.isArray(value))
        parseControlFrame(value as Record<string, unknown>);
      expect(JSON.stringify(value)).toBe(before);
    }
  });
});
