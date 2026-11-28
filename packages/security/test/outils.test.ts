// SPDX-License-Identifier: MIT
/** packages/security/test/outils.test.ts — strict UTF-8 both ways and the ASCII test; `getPy` and `ouPy` of @elpis/common. */
import { describe, expect, it } from "vitest";

import { getPy, ouPy } from "@elpis/common";

import { decodeUtf8Strict, encodeUtf8Strict, estAscii, Utf8EncodeError } from "../src/outils";

describe("strict UTF-8", () => {
  it("refuses to encode a lone surrogate instead of writing U+FFFD", () => {
    expect(() => encodeUtf8Strict("a\ud800")).toThrow(Utf8EncodeError);
    expect(() => encodeUtf8Strict("\udfffa")).toThrow(Utf8EncodeError);
    expect(encodeUtf8Strict("é😀").toString("hex")).toBe("c3a9f09f9880");
    expect(encodeUtf8Strict("\ufeffA").toString("hex")).toBe("efbbbf41");
  });

  it("decodes strictly and keeps a leading byte-order mark in the text", () => {
    expect(decodeUtf8Strict(Buffer.from("efbbbf41", "hex"))).toBe("\ufeffA");
    expect(decodeUtf8Strict(Buffer.from("41efbbbf", "hex"))).toBe("A\ufeff");
    expect(decodeUtf8Strict(Buffer.from("c3a9f09f9880", "hex"))).toBe("é😀");
    expect(decodeUtf8Strict(Buffer.alloc(0))).toBe("");
    expect(decodeUtf8Strict(Buffer.from("eda080", "hex"))).toBeUndefined();
    expect(decodeUtf8Strict(Buffer.from("c0af", "hex"))).toBeUndefined();
    expect(decodeUtf8Strict(Buffer.from("ff", "hex"))).toBeUndefined();
  });

  it("estAscii s'arrête à U+007F", () => {
    expect(estAscii("abc\x7f")).toBe(true);
    expect(estAscii("\x80")).toBe(false);
  });
});

describe("dict de Python", () => {
  it("get ne lit que les propriétés propres", () => {
    const d = JSON.parse('{"__proto__": 1, "a": null}') as Record<string, unknown>;
    expect(getPy(d, "__proto__")).toBe(1);
    expect(getPy(d, "a")).toBeNull();
    expect(getPy({}, "constructor")).toBeNull();
    expect(getPy({}, "toString")).toBeNull();
  });

  it("`v or defaut` suit la vérité de Python", () => {
    expect(ouPy(0, "d")).toBe("d");
    expect(ouPy([], "d")).toBe("d");
    expect(ouPy(Number.NaN, "d")).toBeNaN();
    expect(ouPy("x", "d")).toBe("x");
  });
});
