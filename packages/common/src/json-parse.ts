// SPDX-License-Identifier: MIT
/** packages/common/src/json-parse.ts — JSON readers for exact integers and for rows written by the old Python core. */

const INTEGER_LITERAL = /^-?\d+$/;

/** `JSON.parse` where an integer literal outside the safe range comes back as a `bigint`, everything else as a plain JS value. */
export function parseJsonExactInts(text: string): unknown {
  return JSON.parse(text, (_key: string, value: unknown, context?: { source?: string }) => {
    if (typeof value !== "number" || context?.source === undefined) return value;
    const source = context.source;
    return INTEGER_LITERAL.test(source) && !Number.isSafeInteger(value) ? BigInt(source) : value;
  }) as unknown;
}

const STRING_OR_LITERAL = /"(?:[^"\\]|\\[\s\S])*"|-?Infinity\b|\bNaN\b/g;

/** `JSON.parse`; on a syntax error, one retry that reads the bare `NaN`, `Infinity` and `-Infinity` of the old Python core as `null` (never inside a string); any other failure is rethrown. */
export function parseStoredJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (first) {
    if (!(first instanceof SyntaxError)) throw first;
    let replaced = false;
    const patched = text.replace(STRING_OR_LITERAL, (match) => {
      if (match.startsWith('"')) return match;
      replaced = true;
      return "null";
    });
    if (!replaced) throw first;
    try {
      return JSON.parse(patched) as unknown;
    } catch {
      throw first;
    }
  }
}
