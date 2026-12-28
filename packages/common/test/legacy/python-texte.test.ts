// SPDX-License-Identifier: MIT
/** packages/common/test/legacy/python-texte.test.ts — code-point lengths and prefixes, str.split. */
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { longueurPy, prefixePy, splitPy } from "../../src/legacy/python";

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

describe("negative prefixes", () => {
  it("prefixePy(n < 0) = s[:n]", () => {
    expect(prefixePy("ab\u{1f600}cd", -2)).toBe("ab\u{1f600}");
    expect(prefixePy("abc", -5)).toBe("");
  });
});

const V = JSON.parse(readFileSync(new URL("../vecteurs/python_texte.json", import.meta.url), "utf-8")) as {
  decoupes: { texte: string; morceaux: string[] }[];
};

describe("str.split (recording)", () => {
  it("str.split(): blancs Unicode", () => {
    for (const c of V.decoupes) expect(splitPy(c.texte), JSON.stringify(c)).toEqual(c.morceaux);
  });
});
