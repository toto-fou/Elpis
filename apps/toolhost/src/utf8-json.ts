// SPDX-License-Identifier: MIT
/** apps/toolhost/src/utf8-json.ts — JSON text read from a cache file as bytes: strict UTF-8, then `JSON.parse`. */
import { UTF8 } from "@elpis/common";

/** The value of a JSON text in UTF-8 (a leading byte order mark is dropped); bytes that are not UTF-8 or not JSON throw a SyntaxError. */
export function parseUtf8Json(bytes: Uint8Array): unknown {
  let text: string;
  try {
    text = UTF8.strictNoBom.decode(bytes);
  } catch (e) {
    if (!(e instanceof TypeError)) throw e;
    throw new SyntaxError("the JSON text is not UTF-8", { cause: e });
  }
  const value: unknown = JSON.parse(text);
  return value;
}
