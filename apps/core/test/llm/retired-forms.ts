// SPDX-License-Identifier: MIT
/** apps/core/test/llm/retired-forms.ts — forms of the recorded vectors that only Python's coercions read (no writer, engine or file produces them): the rows that carry them are retired. */

/** Text a number reader of ours refuses: non-ASCII digits or spaces, `1_000`, `nan`/`inf` words. */
export function nonPlainNumberText(v: string): boolean {
  return /\P{ASCII}|\d_\d|^\s*[+-]?(nan|inf|infinity)\s*$/iu.test(v);
}

/** A value, or something inside it, that only Python's coercions read as a number: a boolean as a count, a number written in a Python-only way. */
export function hasNonPlainNumber(v: unknown): boolean {
  if (typeof v === "boolean") return true;
  if (typeof v === "string") return nonPlainNumberText(v);
  if (Array.isArray(v)) return v.some(hasNonPlainNumber);
  if (typeof v === "object" && v !== null) return Object.values(v).some(hasNonPlainNumber);
  return false;
}
