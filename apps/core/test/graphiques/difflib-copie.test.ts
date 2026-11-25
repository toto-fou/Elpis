// SPDX-License-Identifier: MIT
/** apps/core/test/graphiques/difflib-copie.test.ts — la copie locale de get_close_matches et celle de @elpis/commun donnent les mêmes résultats. */
import { getCloseMatches as commun } from "@elpis/commun";
import { describe, expect, it } from "vitest";

import { getCloseMatches as locale } from "../../src/graphiques/moteur/difflib";

function generateur(graine: number): () => number {
  let s = graine;
  return () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296;
}

describe("difflib du moteur de graphiques", () => {
  it("même sortie que @elpis/commun, y compris autojunk et vides", () => {
    const rnd = generateur(7);
    const alphabet = "abcde fgé😀";
    const mot = (max: number) =>
      Array.from(
        { length: Math.floor(rnd() * max) },
        () => alphabet[Math.floor(rnd() * alphabet.length)],
      ).join("");
    for (let essai = 0; essai < 300; essai++) {
      const max = essai % 10 === 0 ? 450 : 12;
      const word = mot(max);
      const possibilites = Array.from({ length: 12 }, () => mot(max));
      for (const [n, cutoff] of [
        [1, 0.78],
        [1, 0.7],
        [3, 0.4],
        [5, 0],
        [3, 1],
      ] as const)
        expect(commun(word, possibilites, n, cutoff)).toEqual(locale(word, possibilites, n, cutoff));
    }
    expect(commun("", ["", "a"], 3, 0.5)).toEqual(locale("", ["", "a"], 3, 0.5));
  });
});
