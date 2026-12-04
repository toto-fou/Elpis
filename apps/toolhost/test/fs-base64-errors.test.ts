// SPDX-License-Identifier: MIT
/** apps/toolhost/test/fs-base64-errors.test.ts — refusal messages of the strict base64 decoder of `write_file` for input that is not ASCII. */
import { describe, expect, it } from "vitest";

import { b64Strict, ErreurB64 } from "../src/mcp/fs/texte";

/** Message of the refusal, or `decoded` when the input is accepted. */
function refusal(input: string): string {
  try {
    b64Strict(input);
    return "decoded";
  } catch (e) {
    if (!(e instanceof ErreurB64)) throw e;
    return e.message;
  }
}

const one = (escaped: string, position: number): string =>
  `'ascii' codec can't encode character '${escaped}' in position ${position}: ordinal not in range(128)`;
const run = (from: number, to: number): string =>
  `'ascii' codec can't encode characters in position ${from}-${to}: ordinal not in range(128)`;

describe("strict base64: input that is not ASCII", () => {
  it("names the first run of non-ASCII characters, positions counted in code points", () => {
    const rows: readonly (readonly [label: string, input: string, message: string])[] = [
      ["Latin-1 letter alone", "\u00e9", one("\\xe9", 0)],
      ["no-break space after data", "YWJj\u00a0", one("\\xa0", 4)],
      ["BMP character", "Y\u20ac", one("\\u20ac", 1)],
      ["astral character", "YW\u{1f600}", one("\\U0001f600", 2)],
      ["lone surrogate", "\ud800", one("\\ud800", 0)],
      ["run of two Latin-1 letters", "\u00e9\u00e8", run(0, 1)],
      ["astral then Latin-1", "\u{1f600}\u00e9", run(0, 1)],
      ["two astral characters inside data", "Y\u{1f600}\u{1f600}Y", run(1, 2)],
      ["first run only", "\u00e9YWJj\u00e8", one("\\xe9", 0)],
      ["checked before padding", "=\u00e9", one("\\xe9", 1)],
    ];
    for (const [label, input, message] of rows) expect(refusal(input), label).toBe(message);
  });
});
