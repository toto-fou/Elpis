// SPDX-License-Identifier: MIT
/** apps/toolhost/test/tar-octal.test.ts — numeric tar header fields: a value that does not fit throws instead of being truncated. */
import { describe, expect, it } from "vitest";

import { octal } from "../src/mcp/skill-run/archive";

describe("octal header field", () => {
  it("writes a value that fits, zero-padded and NUL-terminated", () => {
    const b = Buffer.alloc(16);
    octal(b, 0, 8, 0o644);
    expect(b.subarray(0, 8).toString("latin1")).toBe("0000644\0");
  });

  it("throws a RangeError on overflow instead of truncating", () => {
    expect(() => octal(Buffer.alloc(16), 0, 8, 0o10000000)).toThrow(RangeError);
    expect(() => octal(Buffer.alloc(16), 0, 8, 0o7777777n)).not.toThrow();
  });
});
