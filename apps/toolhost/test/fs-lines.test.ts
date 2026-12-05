// SPDX-License-Identifier: MIT
/** apps/toolhost/test/fs-lines.test.ts — the lines of a file's text as every tool that shows or takes line numbers counts them. */
import { describe, expect, it } from "vitest";

import { textLines, textLinesWithEnds } from "../src/mcp/fs/lines";

const ENDS = ["\n", "\r\n", "\r", "\v", "\f", "\x1c", "\x1d", "\x1e", "\x85", "\u2028", "\u2029"];

describe("textLines and textLinesWithEnds", () => {
  it.each(ENDS)("%j ends a line", (end) => {
    expect(textLines(`a${end}b${end}`)).toEqual(["a", "b"]);
    expect(textLinesWithEnds(`a${end}b${end}`)).toEqual([`a${end}`, `b${end}`]);
  });

  it.each(["\x1f", "\t", " ", "\u00a0", "\ufeff", "\u200b"])("%j stays inside its line", (c) => {
    expect(textLines(`a${c}b\n`)).toEqual([`a${c}b`]);
    expect(textLinesWithEnds(`a${c}b`)).toEqual([`a${c}b`]);
  });

  const TEXTS: readonly [string, string[], string[]][] = [
    ["", [], []],
    ["\n", [""], ["\n"]],
    ["a", ["a"], ["a"]],
    ["a\n\n", ["a", ""], ["a\n", "\n"]],
    ["a\r\rb", ["a", "", "b"], ["a\r", "\r", "b"]],
    ["a\r\n\nb", ["a", "", "b"], ["a\r\n", "\n", "b"]],
    ["\r\n\r\n", ["", ""], ["\r\n", "\r\n"]],
  ];
  it.each(TEXTS)("%j", (text, lines, withEnds) => {
    expect(textLines(text)).toEqual(lines);
    expect(textLinesWithEnds(text)).toEqual(withEnds);
    expect(textLinesWithEnds(text).join("")).toBe(text);
  });
});
