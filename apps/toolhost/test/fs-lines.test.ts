// SPDX-License-Identifier: MIT
/** apps/toolhost/test/fs-lines.test.ts — the lines of a file's text as every tool that shows or takes line numbers counts them: `\r\n`, `\r`, `\n`. */
import { describe, expect, it } from "vitest";

import { lineIndexAt, lineStarts, textLines, textLinesWithEnds } from "../src/mcp/fs/lines";

const ENDS = ["\n", "\r\n", "\r"];

describe("textLines and textLinesWithEnds", () => {
  it.each(ENDS)("%j ends a line", (end) => {
    expect(textLines(`a${end}b${end}`)).toEqual(["a", "b"]);
    expect(textLinesWithEnds(`a${end}b${end}`)).toEqual([`a${end}`, `b${end}`]);
  });

  it.each(["\v", "\f", "\x1c", "\x1d", "\x1e", "\x1f", "\x85", "\u2028", "\u2029", "\t", "\u00a0", "\ufeff"])(
    "%j stays inside its line",
    (c) => {
      expect(textLines(`a${c}b\n`)).toEqual([`a${c}b`]);
      expect(textLinesWithEnds(`a${c}b`)).toEqual([`a${c}b`]);
    },
  );

  const TEXTS: readonly [string, string[], string[]][] = [
    ["", [], []],
    ["\n", [""], ["\n"]],
    ["a", ["a"], ["a"]],
    ["a\n\n", ["a", ""], ["a\n", "\n"]],
    ["a\r\rb", ["a", "", "b"], ["a\r", "\r", "b"]],
    ["a\r\n\nb", ["a", "", "b"], ["a\r\n", "\n", "b"]],
    ["\r\n\r\n", ["", ""], ["\r\n", "\r\n"]],
    ["a\n\rb", ["a", "", "b"], ["a\n", "\r", "b"]],
  ];
  it.each(TEXTS)("%j", (text, lines, withEnds) => {
    expect(textLines(text)).toEqual(lines);
    expect(textLinesWithEnds(text)).toEqual(withEnds);
    expect(textLinesWithEnds(text).join("")).toBe(text);
  });
});

describe("lineStarts and lineIndexAt", () => {
  const TEXT = "ab\r\ncd\ref\ngh";
  it("starts after each line end, `\\r\\n` counted once", () => {
    expect(lineStarts(TEXT)).toEqual([0, 4, 7, 10]);
    expect(lineStarts("a\n")).toEqual([0, 2]);
    expect(lineStarts("")).toEqual([0]);
  });

  const AT: readonly [number, number][] = [
    [0, 0],
    [2, 0],
    [3, 0],
    [4, 1],
    [6, 1],
    [7, 2],
    [10, 3],
    [12, 3],
  ];
  it.each(AT)("offset %i is on line index %i", (offset, index) => {
    expect(lineIndexAt(TEXT, offset)).toBe(index);
  });
});
