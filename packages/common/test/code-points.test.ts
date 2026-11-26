// SPDX-License-Identifier: MIT
/** packages/common/test/code-points.test.ts — `trimKeyText`, `truncateCodePoints` and `codePointLength`. */
import { describe, expect, it } from "vitest";
import { codePointLength, trimKeyText, truncateCodePoints } from "../src";

const STRIPPED = [
  ...Array.from({ length: 5 }, (_, i) => 0x09 + i),
  ...Array.from({ length: 5 }, (_, i) => 0x1c + i),
  0x85,
  0xa0,
  0x1680,
  ...Array.from({ length: 11 }, (_, i) => 0x2000 + i),
  0x2028,
  0x2029,
  0x202f,
  0x205f,
  0x3000,
];

describe("trimKeyText", () => {
  it("strips every code point Python's str.strip() strips, from both ends", () => {
    expect(STRIPPED).toHaveLength(5 + 5 + 3 + 11 + 5);
    for (const code of STRIPPED) {
      const ch = String.fromCodePoint(code);
      expect(trimKeyText(`${ch}${ch}key${ch}`), `U+${code.toString(16)}`).toBe("key");
      expect(trimKeyText(ch)).toBe("");
    }
  });

  it("keeps every other code point at the ends, U+FEFF and U+180E included", () => {
    for (const code of [
      0x00, 0x08, 0x0e, 0x1b, 0x21, 0x84, 0x86, 0xa1, 0x180e, 0x200b, 0x2027, 0x202a, 0x3001, 0xfeff,
    ]) {
      const ch = String.fromCodePoint(code);
      expect(trimKeyText(`${ch}key${ch}`), `U+${code.toString(16)}`).toBe(`${ch}key${ch}`);
    }
  });

  it("differs from trim() exactly on U+001C..U+001F, U+0085 and U+FEFF", () => {
    for (let code = 0; code <= 0xffff; code++) {
      if (code >= 0xd800 && code <= 0xdfff) continue;
      const s = `${String.fromCharCode(code)}k`;
      const differs = s.trim() !== trimKeyText(s);
      expect(differs, `U+${code.toString(16)}`).toBe(
        (code >= 0x1c && code <= 0x1f) || code === 0x85 || code === 0xfeff,
      );
    }
  });

  it("keeps inner whitespace and handles the empty string", () => {
    expect(trimKeyText("  a b\u0085")).toBe("a b");
    expect(trimKeyText("")).toBe("");
  });
});

describe("truncateCodePoints and codePointLength", () => {
  it.each([
    ["a\u{1F600}b", 1, "a", 3],
    ["a\u{1F600}b", 2, "a\u{1F600}", 3],
    ["a\u{1F600}b", 3, "a\u{1F600}b", 3],
    ["\u{1F600}\u{1F600}", 1, "\u{1F600}", 2],
    ["abc", 10, "abc", 3],
    ["abc", 0, "", 3],
    ["", 3, "", 0],
    ["a\u{1F600}b", -1, "a\u{1F600}", 3],
    ["a\u{1F600}b", -5, "", 3],
    ["a\ud83db", 2, "a\ud83d", 3],
    ["\udc00😀", 1, "\udc00", 2],
  ])("%j cut at %i gives %j (length %i)", (text, n, cut, length) => {
    expect(truncateCodePoints(text, n)).toBe(cut);
    expect(codePointLength(text)).toBe(length);
  });

  it("never splits a surrogate pair at the cut point", () => {
    const text = "\u{10000}".repeat(5);
    for (let n = 0; n <= 5; n++) expect(truncateCodePoints(text, n)).toBe("\u{10000}".repeat(n));
  });

  it("handles a non-integer n like the old prefix helper: truncated toward zero without surrogates, whole string with one", () => {
    expect(truncateCodePoints("abcdef", 2.5)).toBe("ab");
    expect(truncateCodePoints("abcdef", -1.5)).toBe("abcde");
    expect(truncateCodePoints("abcdef", Number.NaN)).toBe("");
    expect(truncateCodePoints("a\u{1F600}bcd", 1.5)).toBe("a");
    expect(truncateCodePoints("a\u{1F600}bcd", 2.5)).toBe("a\u{1F600}bcd");
  });

  it("works on a very large string without surrogates and with one", () => {
    const big = "x".repeat(1_500_000);
    expect(codePointLength(big)).toBe(1_500_000);
    expect(truncateCodePoints(big, 10)).toBe("x".repeat(10));
    expect(codePointLength(`${big}\u{1F600}`)).toBe(1_500_001);
    expect(truncateCodePoints(`${big}\u{1F600}`, 1_500_001)).toBe(`${big}\u{1F600}`);
  });
});
