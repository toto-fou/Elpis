// SPDX-License-Identifier: MIT
/** packages/mcp-tools/test/glob-bracket-sets.test.ts — `globMatch` on a name: bracket sets holding the regex set operators or a backslash, same outcomes as Python's `fnmatch.fnmatchcase`. */
import { describe, expect, it } from "vitest";

import { globMatch } from "../src/boite";

const NAMES = ["&", "~", "|", "\\", "-", "a", "b", "c", "d", "e", "]", "^", "[", "x&y", "&&"];

describe("globMatch bracket sets", () => {
  it.each<[string, string]>([
    ["[&]", "100000000000000"],
    ["[&&]", "100000000000000"],
    ["[a&&b]", "100001100000000"],
    ["[~~]", "010000000000000"],
    ["[||]", "001000000000000"],
    ["[\\]", "000100000000000"],
    ["[\\-]", "000110000000000"],
    ["[a-\\]", "000000000000000"],
    ["[\\-a]", "000101000011000"],
    ["[!&]", "011111111111100"],
    ["[&-~]", "111111111111100"],
    ["[a-c&]", "100001110000000"],
    ["[--&]", "000000000000000"],
    ["[&|~\\]", "111100000000000"],
    ["[!\\]", "111011111111100"],
    ["[a-c-e]", "000011110100000"],
    ["[]&]", "100000000010000"],
    ["[!]|]", "110111111101100"],
    ["*[&~]?", "000000000000011"],
    ["[^&]", "100000000001000"],
    ["[[&]", "100000000000100"],
  ])("%j matches the names %s", (pattern, matches) => {
    expect(NAMES.map((n) => (globMatch(n, pattern) ? "1" : "0")).join("")).toBe(matches);
  });
});
