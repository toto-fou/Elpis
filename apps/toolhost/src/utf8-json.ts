// SPDX-License-Identifier: MIT
/** apps/toolhost/src/utf8-json.ts — JSON text read from a cache file as bytes: strict UTF-8, then `JSON.parse`. */

const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true });

/** The value of a JSON text in UTF-8 (a leading byte order mark is dropped); bytes that are not UTF-8 or not JSON throw a SyntaxError. */
export function parseUtf8Json(bytes: Uint8Array): unknown {
  let text: string;
  try {
    text = STRICT_UTF8.decode(bytes);
  } catch (e) {
    if (!(e instanceof TypeError)) throw e;
    throw new SyntaxError("the JSON text is not UTF-8", { cause: e });
  }
  const value: unknown = JSON.parse(text);
  return value;
}
