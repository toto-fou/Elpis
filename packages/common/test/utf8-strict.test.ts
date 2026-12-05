// SPDX-License-Identifier: MIT
/** packages/common/test/utf8-strict.test.ts — the strict UTF-8 encoder refuses a lone surrogate instead of writing U+FFFD; the lossy one writes it `?`. */
import { describe, expect, it } from "vitest";

import { encodeUtf8Strict, Utf8EncodeError, utf8Lossy } from "../src";

describe("encodeUtf8Strict", () => {
  it("refuses to encode a lone surrogate instead of writing U+FFFD", () => {
    expect(() => encodeUtf8Strict("a\ud800")).toThrow(Utf8EncodeError);
    expect(() => encodeUtf8Strict("\udfffa")).toThrow(Utf8EncodeError);
    expect(() => encodeUtf8Strict("a\ud800")).toThrow(
      "'utf-8' codec can't encode character: surrogates not allowed",
    );
  });

  it("encodes well-formed text, a leading U+FEFF included", () => {
    expect(encodeUtf8Strict("é😀").toString("hex")).toBe("c3a9f09f9880");
    expect(encodeUtf8Strict("\ufeffA").toString("hex")).toBe("efbbbf41");
  });

  it("carries a message given by the caller", () => {
    const e = new Utf8EncodeError("position 3");
    expect([e.name, e.message]).toEqual(["Utf8EncodeError", "position 3"]);
  });
});

describe("utf8Lossy", () => {
  it("writes each lone surrogate as `?` and a surrogate pair as its four bytes", () => {
    expect(utf8Lossy("a\ud800b\udfff")).toEqual(Buffer.from("a?b?"));
    expect(utf8Lossy("\udfff\u{1f600}\ud83d").toString("hex")).toBe("3ff09f98803f");
    expect(utf8Lossy("\ufeffé").toString("hex")).toBe("efbbbfc3a9");
  });
});
