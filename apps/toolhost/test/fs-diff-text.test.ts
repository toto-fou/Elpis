// SPDX-License-Identifier: MIT
/** apps/toolhost/test/fs-diff-text.test.ts — the unified diff text write_file returns to the model and the line counts of files_changed, pinned over varied edits. */
import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import { statsLignes } from "../src/mcp/changements";
import { faireDiff, statsDiff } from "../src/mcp/fs/texte";

/** `n` lines `l<i>\n`, the lines listed in `changed` written `L<i>\n`. */
function numbered(n: number, changed: readonly number[] = []): string {
  return Array.from({ length: n }, (_, i) => (changed.includes(i) ? `L${i}\n` : `l${i}\n`)).join("");
}

/** `n` lines cycling over seven texts, every `every`-th line replaced by a unique one (0: none). */
function repeated(n: number, every: number): string {
  return Array.from({ length: n }, (_, i) =>
    every && i % every === 0 ? `changed ${i}\n` : `line ${i % 7}\n`,
  ).join("");
}

const sha256 = (s: string): string => createHash("sha256").update(s).digest("hex");

/** [case, before, after, context lines (default 3), diff text, [added, removed]]. */
type Case = readonly [string, string, string, number | undefined, string, readonly [number, number]];

// prettier-ignore
const CASES: readonly Case[] = [
  ["insertion", "a\nb\nc\n", "a\nb\nX\nc\n", undefined, "--- a/dir/f.txt\n+++ b/dir/f.txt\n@@ -1,3 +1,4 @@\n a\n b\n+X\n c\n", [1, 0]],
  ["deletion", "a\nb\nc\nd\n", "a\nc\nd\n", undefined, "--- a/dir/f.txt\n+++ b/dir/f.txt\n@@ -1,4 +1,3 @@\n a\n-b\n c\n d\n", [0, 1]],
  ["replacement", "one\ntwo\nthree\n", "one\nTWO\nthree\n", undefined, "--- a/dir/f.txt\n+++ b/dir/f.txt\n@@ -1,3 +1,3 @@\n one\n-two\n+TWO\n three\n", [1, 1]],
  ["two hunks", numbered(20), numbered(20, [2, 17]), undefined, "--- a/dir/f.txt\n+++ b/dir/f.txt\n@@ -1,6 +1,6 @@\n l0\n l1\n-l2\n+L2\n l3\n l4\n l5\n@@ -15,6 +15,6 @@\n l14\n l15\n l16\n-l17\n+L17\n l18\n l19\n", [2, 2]],
  ["changes 5 lines apart share one hunk", numbered(12), numbered(12, [2, 8]), undefined, "--- a/dir/f.txt\n+++ b/dir/f.txt\n@@ -1,12 +1,12 @@\n l0\n l1\n-l2\n+L2\n l3\n l4\n l5\n l6\n l7\n-l8\n+L8\n l9\n l10\n l11\n", [2, 2]],
  ["changes 7 lines apart share one hunk", numbered(16), numbered(16, [2, 9]), undefined, "--- a/dir/f.txt\n+++ b/dir/f.txt\n@@ -1,13 +1,13 @@\n l0\n l1\n-l2\n+L2\n l3\n l4\n l5\n l6\n l7\n l8\n-l9\n+L9\n l10\n l11\n l12\n", [2, 2]],
  ["changes 8 lines apart make two hunks", numbered(16), numbered(16, [2, 10]), undefined, "--- a/dir/f.txt\n+++ b/dir/f.txt\n@@ -1,6 +1,6 @@\n l0\n l1\n-l2\n+L2\n l3\n l4\n l5\n@@ -8,7 +8,7 @@\n l7\n l8\n l9\n-l10\n+L10\n l11\n l12\n l13\n", [2, 2]],
  ["crlf", "a\r\nb\r\nc\r\n", "a\r\nB\r\nc\r\n", undefined, "--- a/dir/f.txt\n+++ b/dir/f.txt\n@@ -1,3 +1,3 @@\n a\r\n-b\r\n+B\r\n c\r\n", [1, 1]],
  ["lf to crlf", "a\nb\n", "a\r\nb\r\n", undefined, "--- a/dir/f.txt\n+++ b/dir/f.txt\n@@ -1,2 +1,2 @@\n-a\n-b\n+a\r\n+b\r\n", [0, 0]],
  ["no final newline", "a\nb", "a\nc", undefined, "--- a/dir/f.txt\n+++ b/dir/f.txt\n@@ -1,2 +1,2 @@\n a\n-b+c", [1, 1]],
  ["final newline added", "a\nb", "a\nb\n", undefined, "--- a/dir/f.txt\n+++ b/dir/f.txt\n@@ -1,2 +1,2 @@\n a\n-b+b\n", [0, 0]],
  ["unicode", "\u00e9\n\u{1f600}\n\u4e2d\u6587\n", "\u00e9\n\u{1f603}\n\u4e2d\u6587\n", undefined, "--- a/dir/f.txt\n+++ b/dir/f.txt\n@@ -1,3 +1,3 @@\n \u00e9\n-\u{1f600}\n+\u{1f603}\n \u4e2d\u6587\n", [1, 1]],
  ["empty to text", "", "x\ny\n", undefined, "--- a/dir/f.txt\n+++ b/dir/f.txt\n@@ -0,0 +1,2 @@\n+x\n+y\n", [2, 0]],
  ["text to empty", "x\ny\n", "", undefined, "--- a/dir/f.txt\n+++ b/dir/f.txt\n@@ -1,2 +0,0 @@\n-x\n-y\n", [0, 2]],
  ["both empty", "", "", undefined, "", [0, 0]],
  ["identical", "same\n", "same\n", undefined, "", [0, 0]],
  ["insertion at the start", "b\nc\n", "a\nb\nc\n", undefined, "--- a/dir/f.txt\n+++ b/dir/f.txt\n@@ -1,2 +1,3 @@\n+a\n b\n c\n", [1, 0]],
  ["deletion at the end", "a\nb\nc\n", "a\nb\n", undefined, "--- a/dir/f.txt\n+++ b/dir/f.txt\n@@ -1,3 +1,2 @@\n a\n b\n-c\n", [0, 1]],
  ["context 0", "a\nb\nc\nd\n", "a\nB\nc\nD\n", 0, "--- a/dir/f.txt\n+++ b/dir/f.txt\n@@ -2 +2 @@\n-b\n+B\n@@ -4 +4 @@\n-d\n+D\n", [2, 2]],
  ["context 0 insertion", "a\nb\n", "a\nX\nb\n", 0, "--- a/dir/f.txt\n+++ b/dir/f.txt\n@@ -1,0 +2 @@\n+X\n", [1, 0]],
  ["context 1", "a\nb\nc\nd\ne\nf\n", "a\nB\nc\nd\ne\nF\n", 1, "--- a/dir/f.txt\n+++ b/dir/f.txt\n@@ -1,3 +1,3 @@\n a\n-b\n+B\n c\n@@ -5,2 +5,2 @@\n e\n-f\n+F\n", [2, 2]],
  ["context 5", numbered(20), numbered(20, [3, 15]), 5, "--- a/dir/f.txt\n+++ b/dir/f.txt\n@@ -1,9 +1,9 @@\n l0\n l1\n l2\n-l3\n+L3\n l4\n l5\n l6\n l7\n l8\n@@ -11,10 +11,10 @@\n l10\n l11\n l12\n l13\n l14\n-l15\n+L15\n l16\n l17\n l18\n l19\n", [2, 2]],
  ["form feed and vertical tab", "a\fb\vc\n", "a\fB\vc\n", undefined, "--- a/dir/f.txt\n+++ b/dir/f.txt\n@@ -1 +1 @@\n-a\u000cb\u000bc\n+a\u000cB\u000bc\n", [1, 1]],
  ["unicode line separators", "a\u2028b\u0085c\n", "a\u2028B\u0085c\n", undefined, "--- a/dir/f.txt\n+++ b/dir/f.txt\n@@ -1 +1 @@\n-a\u2028b\u0085c\n+a\u2028B\u0085c\n", [1, 1]],
  ["lone carriage returns", "a\rb\rc", "a\rX\rc", undefined, "--- a/dir/f.txt\n+++ b/dir/f.txt\n@@ -1,3 +1,3 @@\n a\r-b\r+X\r c", [1, 1]],
  ["repeated lines", "x\nx\nx\nx\n", "x\nx\ny\nx\nx\n", undefined, "--- a/dir/f.txt\n+++ b/dir/f.txt\n@@ -1,4 +1,5 @@\n x\n x\n+y\n x\n x\n", [1, 0]],
  ["300 lines, one changed", numbered(300), numbered(300, [150]), undefined, "--- a/dir/f.txt\n+++ b/dir/f.txt\n@@ -148,7 +148,7 @@\n l147\n l148\n l149\n-l150\n+L150\n l151\n l152\n l153\n", [1, 1]],
];

describe("diff text of an edit", () => {
  it.each(CASES)("%s", (_name, before, after, context, diff, stats) => {
    expect(faireDiff(before, after, "dir/f.txt", context)).toBe(diff);
    expect(statsDiff(before, after)).toEqual(stats);
  });

  it("large files: popular lines count as junk past 200 lines, the whole file is replaced", () => {
    const d5000 = faireDiff(repeated(5000, 0), repeated(5000, 97), "big.txt");
    expect([d5000.length, sha256(d5000)]).toEqual([
      80348,
      "b9842258186054284e3b80c65b01b1284f139eae351c4e8559bafca645dfb741",
    ]);
    expect(d5000.startsWith("--- a/big.txt\n+++ b/big.txt\n@@ -1,5000 +1,5000 @@\n-line 0\n")).toBe(true);
    expect(statsDiff(repeated(5000, 0), repeated(5000, 97))).toEqual([5000, 5000]);
    const d250 = faireDiff(repeated(250, 0), repeated(250, 50), "big.txt");
    expect([d250.length, sha256(d250)]).toEqual([
      4070,
      "3ad17c8a432a3cff181c0cedd45f062c472e401d61ebca99a9a8b05662f2efb3",
    ]);
    expect(statsDiff(repeated(250, 0), repeated(250, 50))).toEqual([250, 250]);
  });
});

describe("line counts of files_changed", () => {
  it("counts added and removed lines, header-like lines excluded, null past the caps or off UTF-8", () => {
    expect(statsLignes(Buffer.from("a\nb\n"), Buffer.from("a\nc\nd\n"))).toEqual([2, 1]);
    expect(statsLignes(Buffer.from("++x\n"), Buffer.from("+++y\n--z\n"))).toEqual([1, 1]);
    expect(statsLignes(Buffer.from([0xff]), Buffer.from("x"))).toBeNull();
    expect(statsLignes(Buffer.from("a\r\nb"), Buffer.from("a\nb\nc"))).toEqual([1, 0]);
    expect(statsLignes(Buffer.from(repeated(250, 0)), Buffer.from(repeated(250, 50)))).toEqual([250, 250]);
    expect(statsLignes(Buffer.from(repeated(5000, 0)), Buffer.from(repeated(5000, 97)))).toBeNull();
  });
});
