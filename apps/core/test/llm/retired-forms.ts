// SPDX-License-Identifier: MIT
/** apps/core/test/llm/retired-forms.ts — forms of the recorded vectors that only Python's coercions read (no writer, engine or file produces them): the rows that carry them are retired. */

/** A value, or something inside it, that is a boolean or text where a number is read (a count or a sampling value is a JSON number). */
export function hasNonNumber(v: unknown): boolean {
  if (typeof v === "boolean" || typeof v === "string") return true;
  if (Array.isArray(v)) return v.some(hasNonNumber);
  if (typeof v === "object" && v !== null) return Object.values(v).some(hasNonNumber);
  return false;
}
