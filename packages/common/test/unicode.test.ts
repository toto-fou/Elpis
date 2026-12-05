// SPDX-License-Identifier: MIT
/** packages/common/test/unicode.test.ts — full case folding and the letters of a folder name, pinned to Unicode 15.1 whatever Node's Unicode version. */
import { describe, expect, it } from "vitest";

import { caseFold, isFolderNameAlnum } from "../src/unicode";

describe("caseFold: the caseless form two texts are compared in", () => {
  it.each([
    ["Straße", "strasse"],
    ["ẞ", "ss"],
    ["ﬁ", "fi"],
    ["ΣΑΣ", "σασ"],
    ["ς", "σ"],
    ["İ", "i̇"],
    ["ſ", "s"],
    ["ǅ", "ǆ"],
    ["µ", "μ"],
    ["KK", "kk"],
    ["Ꭰ", "Ꭰ"],
    ["ꭰ", "Ꭰ"],
    ["\u{10400}", "\u{10428}"],
    ["Ᲊ", "Ᲊ"],
  ])("%j", (text, folded) => {
    expect(caseFold(text)).toBe(folded);
  });
});

describe("isFolderNameAlnum: the letters and digits a folder name keeps", () => {
  it("keeps Unicode 15.1's letters and digits, not `_`, `-` or a space", () => {
    expect(["a", "é", "٣", "²", "ᲈ", "_", "-", " "].map((c) => isFolderNameAlnum(c))).toEqual([
      true,
      true,
      true,
      true,
      true,
      false,
      false,
      false,
    ]);
  });

  it("leaves out the letters and digits Unicode 16 and 17 added", () => {
    expect(["Ᲊ", "\u{105c0}", "\u{323b0}"].map((c) => isFolderNameAlnum(c))).toEqual([false, false, false]);
  });
});
