// SPDX-License-Identifier: MIT
/** packages/common/test/json.test.ts — `canonicalJson` replays the canonical rows of the Python vectors and refuses lone surrogates. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { canonicalJson } from "../src";

interface Cas {
  nom: string;
  entree: unknown;
  options: unknown;
  sortie: string;
}

const vecteurs = JSON.parse(readFileSync(new URL("./vecteurs/json.json", import.meta.url), "utf-8")) as {
  cas: Cas[];
};

describe("canonical rows of the json.dumps vectors", () => {
  const rows = vecteurs.cas.filter((c) => c.options === "canonique");

  it("covers the canonical rows", () => {
    expect(rows.length).toBeGreaterThan(10);
  });

  for (const [i, cas] of rows.entries()) {
    it(`${i} ${cas.nom}`, () => {
      if (cas.nom.endsWith("_demi_paires")) expect(() => canonicalJson(cas.entree)).toThrow(RangeError);
      else expect(canonicalJson(cas.entree)).toBe(cas.sortie);
    });
  }
});
