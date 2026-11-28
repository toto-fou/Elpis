// SPDX-License-Identifier: MIT
/** apps/toolhost/src/utf8-json.ts — JSON text received as bytes (request bodies, cache files): strict UTF-8, then `JSON.parse`. */
import { HttpError } from "@elpis/common";

const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true });
/** A string literal (kept as is) or a bare NaN, Infinity or -Infinity literal. */
const STRING_OR_NON_FINITE = /"(?:[^"\\]|\\[\s\S])*"?|-?Infinity|NaN/gu;

/** A text in a form Python's `json.loads` read and JSON does not define: UTF-16 or UTF-32, or a bare NaN or Infinity. */
export class NonStandardJsonError extends SyntaxError {
  override name = "NonStandardJsonError";
}

/** UTF-16 or UTF-32 as `json.detect_encoding` sees it: a byte order mark, or a NUL among the first bytes. */
function isUtf16Or32(b: Uint8Array): boolean {
  if ((b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff)) return true;
  if (b.length >= 4) return b[0] === 0 || b[1] === 0;
  return b.length === 2 && (b[0] === 0 || b[1] === 0);
}

/** The text with each bare non-finite literal replaced (strings untouched), or `null` when it has none. */
function replaceNonFinite(text: string, by: (literal: string) => string): string | null {
  let replaced = false;
  const out = text.replace(STRING_OR_NON_FINITE, (m) => {
    if (m.startsWith('"')) return m;
    replaced = true;
    return by(m);
  });
  return replaced ? out : null;
}

/** JSON.parse of `text`; with `nonFinite`, a bare NaN or ±Infinity is read as ±Infinity (an unusable number). */
function parseText(text: string, nonFinite: boolean): unknown {
  try {
    return JSON.parse(text);
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    const nulls = replaceNonFinite(text, () => "null");
    if (nulls === null) throw e;
    try {
      JSON.parse(nulls);
    } catch (again) {
      if (again instanceof SyntaxError) throw e;
      throw again;
    }
    if (!nonFinite) throw new NonStandardJsonError("NaN and Infinity are not JSON", { cause: e });
    return JSON.parse(replaceNonFinite(text, (m) => (m.startsWith("-") ? "-1e999" : "1e999")) ?? text);
  }
}

/** The value of a JSON text in UTF-8 (a leading byte order mark is dropped); bytes that are not UTF-8 or not JSON throw a SyntaxError, a NonStandardJsonError for a form `json.loads` read. */
export function parseUtf8Json(bytes: Uint8Array, o: { nonFinite?: boolean } = {}): unknown {
  if (isUtf16Or32(bytes)) throw new NonStandardJsonError("the JSON text is UTF-16 or UTF-32");
  let text: string;
  try {
    text = STRICT_UTF8.decode(bytes);
  } catch (e) {
    if (!(e instanceof TypeError)) throw e;
    throw new SyntaxError("the JSON text is not UTF-8", { cause: e });
  }
  return parseText(text, o.nonFinite === true);
}

/** The body of a route that lets a body that is not JSON fail (500): a form `json.loads` read is the client's mistake, a 400. */
export function requestJson(bytes: Uint8Array, o: { nonFinite?: boolean } = {}): unknown {
  try {
    return parseUtf8Json(bytes, o);
  } catch (e) {
    if (e instanceof NonStandardJsonError) throw new HttpError(400, "Corps JSON invalide");
    throw e;
  }
}
