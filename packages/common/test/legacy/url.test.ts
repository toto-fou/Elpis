// SPDX-License-Identifier: MIT
/** packages/common/test/legacy/url.test.ts — `quotePy` replays CPython's `urllib.parse.quote` vectors. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { quotePy } from "../../src/legacy/url";

const { quotes } = JSON.parse(readFileSync(new URL("../vecteurs/url.json", import.meta.url), "utf-8")) as {
  quotes: { texte: string; safe: string; sortie: string }[];
};

describe("vecteurs de urllib.parse.quote", () => {
  for (const [i, q] of quotes.entries()) {
    it(`${i} ${JSON.stringify(q.texte)} safe=${JSON.stringify(q.safe)}`, () => {
      expect(quotePy(q.texte, q.safe)).toBe(q.sortie);
    });
  }
  it("une demi-paire isolée lève comme l'encodeur UTF-8 strict", () => {
    expect(() => quotePy("a\ud800b")).toThrow(RangeError);
  });
});
