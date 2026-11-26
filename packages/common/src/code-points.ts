// SPDX-License-Identifier: MIT
/** packages/common/src/code-points.ts — key-text trimming and code point counting, the exact semantics persisted data depends on. */

function isStrippedWhitespace(code: number): boolean {
  return (
    (code >= 0x09 && code <= 0x0d) ||
    (code >= 0x1c && code <= 0x20) ||
    code === 0x85 ||
    code === 0xa0 ||
    code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200a) ||
    code === 0x2028 ||
    code === 0x2029 ||
    code === 0x202f ||
    code === 0x205f ||
    code === 0x3000
  );
}

/** Python's `str.strip()`: removes U+0009..U+000D, U+001C..U+0020, U+0085, U+00A0, U+1680, U+2000..U+200A, U+2028, U+2029, U+202F, U+205F, U+3000; unlike `trim()` it strips U+001C..U+001F and U+0085 and keeps U+FEFF. */
export function trimKeyText(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && isStrippedWhitespace(text.charCodeAt(start))) start++;
  while (end > start && isStrippedWhitespace(text.charCodeAt(end - 1))) end--;
  return text.slice(start, end);
}

/** Number of code points (an astral character counts once, a lone surrogate counts as one). */
export function codePointLength(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    count++;
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) i++;
    }
  }
  return count;
}

/** The first `n` code points of `text` (never splits a surrogate pair; a lone surrogate counts as one); a negative `n` drops the last `-n` code points, like `s[:n]`. */
export function truncateCodePoints(text: string, n: number): string {
  if (n < 0) return Array.from(text).slice(0, n).join("");
  let end = 0;
  for (let count = 0; count < n && end < text.length; count++) {
    end += (text.codePointAt(end) ?? 0) > 0xffff ? 2 : 1;
  }
  return text.slice(0, end);
}
