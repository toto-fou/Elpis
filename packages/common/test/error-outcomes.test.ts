// SPDX-License-Identifier: MIT
/** packages/common/test/error-outcomes.test.ts — the sentences of the decoding and encoding refusals that other packages and the core read, and what `estErreurValeur` counts. */
import { describe, expect, it } from "vitest";

import { decoderUtf8, estErreurValeur, quoteLatin1 } from "../src";

function capture(f: () => unknown): unknown {
  try {
    f();
  } catch (e) {
    return e;
  }
  return null;
}

describe("strict UTF-8 decoding", () => {
  it("a byte that is not UTF-8 is refused with the CPython sentence and counts as a value error", () => {
    const e = capture(() => decoderUtf8(Buffer.from([0x61, 0xff, 0x62])));
    expect((e as Error).message).toBe(
      "'utf-8' codec can't decode byte 0xff in position 1: invalid start byte",
    );
    expect(estErreurValeur(e)).toBe(true);
  });

  it("an unexpected end of data is refused with its own sentence", () => {
    const e = capture(() => decoderUtf8(Buffer.from([0x61, 0xc3])));
    expect((e as Error).message).toBe(
      "'utf-8' codec can't decode byte 0xc3 in position 1: unexpected end of data",
    );
  });
});

describe("latin-1 encoding of an address", () => {
  it("a character above U+00FF is refused with the codec's sentence and counts as a value error", () => {
    const e = capture(() => quoteLatin1("http://h/€"));
    expect((e as Error).message).toBe("'latin-1' codec can't encode character");
    expect(estErreurValeur(e)).toBe(true);
  });
});
