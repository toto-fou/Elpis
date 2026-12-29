// SPDX-License-Identifier: MIT
/** packages/common/src/white-space.ts — the one definition of the white space around or inside a value read from config.json, the environment, stored data or a tool argument. */
const WHITE_SPACE = /^\p{White_Space}$/u;

/** The words of a text: runs of Unicode white space separate them, no empty word. */
export function splitWords(text: string): string[] {
  return text.split(/\p{White_Space}+/u).filter((word) => word !== "");
}

/** `text` without its surrounding white space: the characters of the Unicode White_Space property (U+FEFF is not white space). */
export function trimWhiteSpace(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && WHITE_SPACE.test(text.charAt(start))) start++;
  while (end > start && WHITE_SPACE.test(text.charAt(end - 1))) end--;
  return text.slice(start, end);
}
