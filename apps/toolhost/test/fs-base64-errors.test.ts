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

const at = (index: number): string => `Non-ASCII character at index ${index}`;

describe("strict base64: input that is not ASCII", () => {
  it("names the UTF-16 index of the first non-ASCII character", () => {
    const rows: readonly (readonly [label: string, input: string, message: string])[] = [
      ["Latin-1 letter alone", "\u00e9", at(0)],
      ["no-break space after data", "YWJj\u00a0", at(4)],
      ["BMP character", "Y\u20ac", at(1)],
      ["astral character", "YW\u{1f600}", at(2)],
      ["lone surrogate", "\ud800", at(0)],
      ["run of two Latin-1 letters", "\u00e9\u00e8", at(0)],
      ["astral then Latin-1", "\u{1f600}\u00e9", at(0)],
      ["two astral characters inside data", "Y\u{1f600}\u{1f600}Y", at(1)],
      ["first run only", "\u00e9YWJj\u00e8", at(0)],
      ["checked before padding", "=\u00e9", at(1)],
    ];
    for (const [label, input, message] of rows) expect(refusal(input), label).toBe(message);
  });
});
