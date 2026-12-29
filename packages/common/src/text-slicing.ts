// SPDX-License-Identifier: MIT
/** packages/common/src/text-slicing.ts — surrogate-safe slicing, splitting and character-set trimming of strings. */

const isHigh = (code: number): boolean => code >= 0xd800 && code <= 0xdbff;
const isLow = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff;

/** `slice`'s bound rules: truncate toward zero, NaN is 0, negative counts from the end, clamped to [0, length]. */
function bound(value: number, length: number): number {
  const n = Math.trunc(value) || 0;
  return n < 0 ? Math.max(length + n, 0) : Math.min(n, length);
}

/** `text.slice(start, end)` that never returns half of a surrogate pair: a unit orphaned by a cut inside a pair is dropped; a lone surrogate already in the text is kept. */
export function safeSlice(text: string, start: number, end?: number): string {
  let from = bound(start, text.length);
  let to = end === undefined ? text.length : bound(end, text.length);
  if (from >= to) return "";
  if (from > 0 && isHigh(text.charCodeAt(from - 1)) && isLow(text.charCodeAt(from))) from++;
  if (to < text.length && isHigh(text.charCodeAt(to - 1)) && isLow(text.charCodeAt(to))) to--;
  return text.slice(from, to);
}

/** `text` without the leading UTF-16 units that appear in `chars`. */
export function trimStartChars(text: string, chars: string): string {
  let start = 0;
  while (start < text.length && chars.includes(text[start]!)) start++;
  return text.slice(start);
}

/** `text` without the trailing UTF-16 units that appear in `chars`. */
export function trimEndChars(text: string, chars: string): string {
  let end = text.length;
  while (end > 0 && chars.includes(text[end - 1]!)) end--;
  return text.slice(0, end);
}

/** `text` without the leading and trailing UTF-16 units that appear in `chars`. */
export function trimChars(text: string, chars: string): string {
  return trimEndChars(trimStartChars(text, chars), chars);
}

/** `text` cut at the first `max` occurrences of `separator`: at most `max + 1` fields, the last one holding the rest. */
export function splitFields(text: string, separator: string, max: number): string[] {
  const fields: string[] = [];
  let rest = text;
  while (fields.length < max) {
    const at = rest.indexOf(separator);
    if (at < 0) break;
    fields.push(rest.slice(0, at));
    rest = rest.slice(at + separator.length);
  }
  fields.push(rest);
  return fields;
}
