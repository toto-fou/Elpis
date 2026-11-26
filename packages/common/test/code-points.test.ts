// SPDX-License-Identifier: MIT
/** packages/common/test/code-points.test.ts — `trimKeyText`. */
import { describe, expect, it } from "vitest";
import { trimKeyText } from "../src";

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
