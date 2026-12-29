// SPDX-License-Identifier: MIT
/** packages/security/test/outils.test.ts — strict UTF-8 decoding and the ASCII test. */
import { describe, expect, it } from "vitest";
import { isAscii } from "@elpis/common";

import { decodeUtf8Strict } from "../src/outils";

describe("strict UTF-8", () => {
  it("decodes strictly and keeps a leading byte-order mark in the text", () => {
    expect(decodeUtf8Strict(Buffer.from("efbbbf41", "hex"))).toBe("\ufeffA");
    expect(decodeUtf8Strict(Buffer.from("41efbbbf", "hex"))).toBe("A\ufeff");
    expect(decodeUtf8Strict(Buffer.from("c3a9f09f9880", "hex"))).toBe("é😀");
    expect(decodeUtf8Strict(Buffer.alloc(0))).toBe("");
    expect(decodeUtf8Strict(Buffer.from("eda080", "hex"))).toBeUndefined();
    expect(decodeUtf8Strict(Buffer.from("c0af", "hex"))).toBeUndefined();
    expect(decodeUtf8Strict(Buffer.from("ff", "hex"))).toBeUndefined();
  });

  it("isAscii s'arrête à U+007F", () => {
    expect(isAscii("abc\x7f")).toBe(true);
    expect(isAscii("\x80")).toBe(false);
  });
});
