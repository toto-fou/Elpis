// SPDX-License-Identifier: MIT
/** packages/common/src/code-points.ts — the ASCII test and key-text trimming, the exact semantics persisted data depends on. */

/** True when every unit of `text` is below U+0080. */
export function isAscii(text: string): boolean {
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) > 0x7f) return false;
  return true;
}

/** The whitespace `trimKeyText` strips. */
export function isStrippedWhitespace(code: number): boolean {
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

/** Whitespace strip: removes U+0009..U+000D, U+001C..U+0020, U+0085, U+00A0, U+1680, U+2000..U+200A, U+2028, U+2029, U+202F, U+205F, U+3000; unlike `trim()` it strips U+001C..U+001F and U+0085 and keeps U+FEFF. */
export function trimKeyText(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && isStrippedWhitespace(text.charCodeAt(start))) start++;
  while (end > start && isStrippedWhitespace(text.charCodeAt(end - 1))) end--;
  return text.slice(start, end);
}
