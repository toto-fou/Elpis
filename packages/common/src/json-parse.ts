// SPDX-License-Identifier: MIT
/** packages/common/src/json-parse.ts — JSON readers for exact integers and for rows written by the old Python core. */

const INTEGER_LITERAL = /^-?\d+$/;
/** Python refuses to convert an integer literal of more than 4300 digits. */
const MAX_INTEGER_DIGITS = 4300;

/** `JSON.parse` where an integer literal outside the safe range comes back as a `bigint` (`-0` as `0`), else a plain JS value; an integer literal of more than 4300 digits throws a RangeError, and `1.0` or `1e3` is accepted as the plain number 1 or 1000. Read where such an integer must keep its digits: the arguments of a tool call, the frames of the Office worker. */
export function parseJsonExactInts(text: string): unknown {
  return JSON.parse(text, (_key: string, value: unknown, context?: { source?: string }) => {
    if (typeof value !== "number" || context?.source === undefined) return value;
    const source = context.source;
    if (!INTEGER_LITERAL.test(source)) return value;
    if (source.length - (source.startsWith("-") ? 1 : 0) > MAX_INTEGER_DIGITS) {
      throw new RangeError("integer literal of more than 4300 digits");
    }
    return Number.isSafeInteger(value) ? value + 0 : BigInt(source);
  }) as unknown;
}

/** A string literal (to skip) up to its closing quote or the end of the text (it can never fail to match, so the scan stays linear), or a bare NaN/Infinity literal; linear on any input. */
const STRING_OR_LITERAL = /"(?:[^"\\]|\\[\s\S]?)*"?|-?Infinity\b|\bNaN\b/g;
const BARE_NON_FINITE = /NaN|Infinity/;

/** `JSON.parse` of a stored column in plain JS values (unsafe integers rounded, `1.0` read as 1: NOT a reader for the "values" mode that keeps floats and bigint); on a syntax error, one retry reads the bare `NaN`, `Infinity` and `-Infinity` of the old Python core as `null` (never inside a string); any other failure is rethrown. */
export function parseStoredJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (first) {
    if (!(first instanceof SyntaxError) || !BARE_NON_FINITE.test(text)) throw first;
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

/** Whitespace then a colon: what follows an object key. */
const KEY_END = /[ \t\n\r]*:/y;

/** `JSON.parse` of a file written by Python's `json.dumps` (config.json, mcp.json): the bare `NaN`, `Infinity` and `-Infinity` (in value position, never inside a string) are read as those numbers, so each key's own reading decides what they mean; any other failure is the first SyntaxError. */
export function parseJsonNonFinite(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (first) {
    if (!(first instanceof SyntaxError) || !BARE_NON_FINITE.test(text)) throw first;
    let mark = "non-finite:";
    while (text.includes(mark)) mark += "~";
    const literals = new Map<string, number>([
      [`"${mark}NaN"`, Number.NaN],
      [`"${mark}Infinity"`, Infinity],
      [`"${mark}-Infinity"`, -Infinity],
    ]);
    let asKey = false;
    const patched = text.replace(STRING_OR_LITERAL, (match: string, offset: number) => {
      if (match.startsWith('"')) return match;
      KEY_END.lastIndex = offset + match.length;
      if (KEY_END.test(text)) asKey = true;
      return `"${mark}${match}"`;
    });
    if (asKey) throw first;
    try {
      return JSON.parse(patched, (_key: string, value: unknown, context?: { source?: string }) =>
        typeof value === "string" && context?.source !== undefined
          ? (literals.get(context.source) ?? value)
          : value,
      ) as unknown;
    } catch {
      throw first;
    }
  }
}
