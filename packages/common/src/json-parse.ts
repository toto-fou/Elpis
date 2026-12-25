// SPDX-License-Identifier: MIT
/** packages/common/src/json-parse.ts — JSON readers and writers for exact integers, and readers for rows written by earlier versions. */
import { estDict } from "./dict";
import type { Dict } from "./dict";
import { rawJSON } from "./json";

const INTEGER_LITERAL = /^-?\d+$/;
/** An integer literal of more than 4300 digits is refused. */
const MAX_INTEGER_DIGITS = 4300;

/** The refusal of an integer literal of more than 4300 digits by `parseJsonExactInts`; any other RangeError of a reader with a reviver is nesting too deep for it. */
export class IntegerTooLongError extends RangeError {
  override name = "IntegerTooLongError";
}

/** `JSON.parse` where an integer literal outside the safe range comes back as a `bigint` (`-0` as `0`), else a plain JS value; an integer literal of more than 4300 digits throws an IntegerTooLongError, and `1.0` or `1e3` is accepted as the plain number 1 or 1000. Read where such an integer must keep its digits: the arguments of a tool call, the frames of the Office worker. */
export function parseJsonExactInts(text: string): unknown {
  return JSON.parse(text, (_key: string, value: unknown, context?: { source?: string }) => {
    if (typeof value !== "number" || context?.source === undefined) return value;
    const source = context.source;
    if (!INTEGER_LITERAL.test(source)) return value;
    if (source.length - (source.startsWith("-") ? 1 : 0) > MAX_INTEGER_DIGITS) {
      throw new IntegerTooLongError("integer literal of more than 4300 digits");
    }
    return Number.isSafeInteger(value) ? value + 0 : BigInt(source);
  }) as unknown;
}

/** A run of 16 digits: every integer literal beyond 2^53 holds one. */
const LONG_DIGITS = /[0-9]{16}/u;

/** `JSON.parse`, or `parseJsonExactInts` when the text holds a run of 16 digits: an integer beyond 2^53 comes back as a `bigint`; a RangeError when it cannot be read exactly (more than 4300 digits, nesting too deep for the reviver). */
export function parseJsonLongInts(text: string): unknown {
  return LONG_DIGITS.test(text) ? parseJsonExactInts(text) : (JSON.parse(text) as unknown);
}

/** A `bigint` as a raw JSON value of its digits, any other value as it is. */
function bigintDigits(_key: string, v: unknown): unknown {
  return typeof v === "bigint" ? rawJSON(v.toString()) : v;
}

/** `JSON.stringify` where a `bigint` is written as its digits, which `parseJsonExactInts` reads back; `space` indents as in `JSON.stringify`. A value without one is written by `JSON.stringify` alone (a replacer lowers the nesting it can write); one with a bigint throws a TypeError there and is written again with the replacer, which throws any other TypeError again. */
export function stringifyExactInts(value: unknown, space?: number): string {
  try {
    return JSON.stringify(value, null, space);
  } catch (e) {
    if (!(e instanceof TypeError)) throw e;
    return JSON.stringify(value, bigintDigits, space);
  }
}

/** `v` with each `bigint` replaced by a raw JSON value of its digits; a part without one is shared, not copied. */
function bigintsAsRaw(v: unknown): unknown {
  if (typeof v === "bigint") return rawJSON(v.toString());
  if (Array.isArray(v)) {
    const out = v.map(bigintsAsRaw);
    return out.some((x, i) => x !== v[i]) ? out : v;
  }
  if (!estDict(v)) return v;
  const entries = Object.entries(v).map(([k, x]): [string, unknown] => [k, bigintsAsRaw(x)]);
  return entries.some(([k, x]) => x !== v[k]) ? Object.fromEntries(entries) : v;
}

/** `args` for a writer that calls `JSON.stringify` itself (an MCP transport of the SDK): each `bigint` inside replaced by a raw JSON value of its digits. */
export function bigintsAsRawJson(args: Dict): Dict {
  const out = bigintsAsRaw(args);
  return estDict(out) ? out : args;
}

/** A string literal (to skip) up to its closing quote or the end of the text (it can never fail to match, so the scan stays linear), or a bare NaN/Infinity literal; linear on any input. */
const STRING_OR_LITERAL = /"(?:[^"\\]|\\[\s\S]?)*"?|-?Infinity\b|\bNaN\b/g;
const BARE_NON_FINITE = /NaN|Infinity/;

/** A stored column or an engine's JSON read by `read`, by default `JSON.parse` in plain JS values (unsafe integers rounded, `1.0` read as 1: NOT a reader for the "values" mode that keeps floats and bigint); on a SyntaxError, one retry reads the bare `NaN`, `Infinity` and `-Infinity` written by earlier versions as `null` (never inside a string); a RangeError of `read` is thrown as is, any other failure of the retry as the first SyntaxError. */
export function parseStoredJson(text: string, read: (text: string) => unknown = plainJson): unknown {
  try {
    return read(text);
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
      return read(patched);
    } catch (e) {
      if (e instanceof RangeError) throw e;
      throw first;
    }
  }
}

/** `JSON.parse` in plain JS values. */
function plainJson(text: string): unknown {
  return JSON.parse(text) as unknown;
}

/** Whitespace then a colon: what follows an object key. */
const KEY_END = /[ \t\n\r]*:/y;

/** `JSON.parse` of a config file (config.json, mcp.json) that may hold bare `NaN`, `Infinity` and `-Infinity` (in value position, never inside a string), read as those numbers, so each key's own reading decides what they mean; `reviver` sees every other value as `JSON.parse` hands it over; any other failure is the first SyntaxError. */
export function parseJsonNonFinite(
  text: string,
  reviver?: (key: string, value: unknown, context?: { source?: string }) => unknown,
): unknown {
  try {
    return JSON.parse(text, reviver) as unknown;
  } catch (first) {
    if (!(first instanceof SyntaxError) || !BARE_NON_FINITE.test(text)) throw first;
    let run = -1;
    for (const m of text.matchAll(/non-finite:(~*)/gu)) run = Math.max(run, m[1]!.length);
    const mark = `non-finite:${"~".repeat(run + 1)}`;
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
      return JSON.parse(patched, (key: string, value: unknown, context?: { source?: string }) => {
        const literal =
          typeof value === "string" && context?.source !== undefined
            ? literals.get(context.source)
            : undefined;
        if (literal !== undefined) return literal;
        return reviver === undefined ? value : reviver(key, value, context);
      }) as unknown;
    } catch {
      throw first;
    }
  }
}
