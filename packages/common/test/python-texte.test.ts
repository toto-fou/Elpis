// SPDX-License-Identifier: MIT
/** packages/common/test/python-texte.test.ts — code-point lengths and prefixes, str.split and Unicode 15.1 letters and digits. */
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { estAlnumPy, longueurPy, prefixePy, splitPy } from "../src/python";

describe("points de code : chemins rapides", () => {
  it("longueurPy and prefixePy count like Array.from, lone surrogates included", () => {
    const textes = [
      "",
      "abc",
      "a\u{1f600}b",
      "\ud800x\udc00",
      "\u{1f600}\u{1f601}",
      "x\udbff",
      "\udc00\ud800",
    ];
    for (const t of textes) {
      const points = Array.from(t);
      expect(longueurPy(t), t).toBe(points.length);
      for (const n of [0, 1, 2, 3, 10])
        expect(prefixePy(t, n), `${t} ${n}`).toBe(points.slice(0, n).join(""));
    }
  });
});

describe("lettres et chiffres d'Unicode 15.1", () => {
  it("estAlnumPy écarte les ajouts d'Unicode 16 et 17 que connaît Node ; prefixePy(n < 0) = s[:n]", () => {
    expect(["a", "é", "٣", "²", "\u1c88", "_", "-", " "].map(estAlnumPy)).toEqual([
      true,
      true,
      true,
      true,
      true,
      false,
      false,
      false,
    ]);
    expect(["\u1c89", "\u{105c0}", "\u{323b0}"].map(estAlnumPy)).toEqual([false, false, false]);
    expect(prefixePy("ab\u{1f600}cd", -2)).toBe("ab\u{1f600}");
    expect(prefixePy("abc", -5)).toBe("");
  });
});

const V = JSON.parse(readFileSync(new URL("./vecteurs/python_texte.json", import.meta.url), "utf-8")) as {
  decoupes: { texte: string; sep: string | null; max: number; morceaux?: string[]; erreur?: string }[];
};

describe("str.split (recording)", () => {
  it("str.split(sep, maxsplit) : séparateur, blancs Unicode, reste après maxsplit, séparateur vide", () => {
    for (const c of V.decoupes) {
      const appel = (): string[] => splitPy(c.texte, c.sep, c.max);
      if (c.erreur !== undefined) expect(appel, JSON.stringify(c)).toThrow(c.erreur);
      else expect(appel(), JSON.stringify(c)).toEqual(c.morceaux);
    }
  });
});
