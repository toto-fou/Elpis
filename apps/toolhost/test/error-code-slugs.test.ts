// SPDX-License-Identifier: MIT
/** apps/toolhost/test/error-code-slugs.test.ts — stable error codes of the shell and git tools: the message head turned into `[a-z0-9_]`, 40 at most. */
import { describe, expect, it } from "vitest";

import { gitErrorCode } from "../src/mcp/git/common";
import { codeErreur } from "../src/mcp/shell/outil";

const ROWS: readonly (readonly [string, string])[] = [
  ["Bad thing happened", "bad_thing_happened"],
  ["__x__", "x"],
  ["  ---  ", ""],
  ["_", ""],
  ["Erreur: d\u00e9tail", "erreur"],
  ["caf\u00e9 cr\u00e8me br\u00fbl\u00e9e", "caf_cr_me_br_l_e"],
  ["a".repeat(60), "a".repeat(40)],
  ["a".repeat(39) + " b", "a".repeat(39)],
  ["a".repeat(38) + " bc", "a".repeat(38) + "_b"],
  ["Stopped (signal)", "stopped"],
  ["Done. Next", "done"],
  ["x" + "_".repeat(50_000) + "!", "x"],
  ["_".repeat(50_000) + "y", "y"],
];

describe("error code slugs", () => {
  it.each(ROWS)("shell: %j gives %j (or the fallback)", (message, code) => {
    expect(codeErreur(message)).toBe(code || "shell_error");
  });

  it.each(ROWS)("git: %j gives %j (or the fallback)", (message, code) => {
    expect(gitErrorCode(message)).toBe(code || "git_error");
  });

  it("known messages keep their table code", () => {
    expect(codeErreur("lone surrogate, not encodable as UTF-8")).toBe("invalid_text");
    expect(gitErrorCode("repo must be a RELATIVE path")).toBe("repo_not_relative");
  });
});
