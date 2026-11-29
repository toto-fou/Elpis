// SPDX-License-Identifier: MIT
/** packages/browser/test/error-code-slug.test.ts — `codeNavigateur`: a clean code kept, a known message mapped, otherwise the message slug, 40 at most. */
import { describe, expect, it } from "vitest";

import { codeNavigateur } from "../src/client";

describe("codeNavigateur", () => {
  it.each<[string, string]>([
    ["already_code", "already_code"],
    ["a__", "a__"],
    ["Bad Thing Happened", "bad_thing_happened"],
    ["__X__", "x"],
    ["  ---  ", "browser_error"],
    ["", "browser_error"],
    ["caf\u00e9: cr\u00e8me", "caf_cr_me"],
    ["A".repeat(60), "a".repeat(40)],
    ["A".repeat(39) + " B", "a".repeat(39) + "_"],
    ["Timeout (5000 ms)", "timeout"],
    ["X" + "_".repeat(50_000) + "!", "x"],
    ["_".repeat(50_000) + "Y", "y"],
  ])("%j gives %j", (message, code) => {
    expect(codeNavigateur(message)).toBe(code);
  });
});
