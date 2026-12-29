// SPDX-License-Identifier: MIT
/** packages/common/test/legacy/json.test.ts — `pyJsonDumps` replays Python's `json.dumps` vectors. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { pyJsonDumps } from "../../src/legacy/json";
import type { OptionsDumps } from "../../src/legacy/json";

interface OptionsPython {
  ensure_ascii?: boolean;
  sort_keys?: boolean;
  separators?: [string, string];
  indent?: number;
}

/** Options no caller has: their recorded cases are left aside. */
const isUnused = (o: OptionsPython): boolean => o.sort_keys !== undefined || o.indent !== undefined;

interface Cas {
  nom: string;
  entree: unknown;
  options: OptionsPython | "canonique";
  sortie: string;
}

const vecteurs = JSON.parse(readFileSync(new URL("../vecteurs/json.json", import.meta.url), "utf-8")) as {
  cas: Cas[];
};

function versOptions(o: OptionsPython): OptionsDumps {
  const options: OptionsDumps = {};
  if (o.ensure_ascii !== undefined) options.ensureAscii = o.ensure_ascii;
  if (o.separators !== undefined) options.separators = o.separators;
  return options;
}

describe("vecteurs Python de json.dumps", () => {
  const rows = vecteurs.cas.filter(
    (c): c is Cas & { options: OptionsPython } => c.options !== "canonique" && !isUnused(c.options),
  );

  it("couvre tous les cas générés", () => {
    expect(rows.length).toBeGreaterThan(50);
  });

  for (const [i, cas] of rows.entries()) {
    it(`${i} ${cas.nom} ${JSON.stringify(cas.options)}`, () => {
      expect(pyJsonDumps(cas.entree, versOptions(cas.options))).toBe(cas.sortie);
    });
  }
});

describe("pyJsonDumps hors vecteurs", () => {
  it("écrit NaN et les infinis comme Python, ou refuse avec allowNan=false", () => {
    expect(pyJsonDumps([Number.NaN, Infinity, -Infinity])).toBe("[NaN, Infinity, -Infinity]");
    expect(() => pyJsonDumps(Number.NaN, { allowNan: false })).toThrow(RangeError);
  });

  it("écrit un grand entier en chiffres, comme un int Python", () => {
    expect(pyJsonDumps(1e21)).toBe("1000000000000000000000");
    expect(pyJsonDumps(12345678901234567890n)).toBe("12345678901234567890");
  });

  it("ignore une clé undefined et écrit null dans une liste, comme JSON.stringify", () => {
    expect(pyJsonDumps({ a: undefined, b: 1 })).toBe('{"b": 1}');
    expect(pyJsonDumps([undefined])).toBe("[null]");
    expect(() => pyJsonDumps(undefined)).toThrow(TypeError);
  });

  it("refuse une référence circulaire", () => {
    const a: Record<string, unknown> = {};
    a["moi"] = a;
    expect(() => pyJsonDumps(a)).toThrow(TypeError);
  });

  it("accepte une même valeur à deux endroits (pas une boucle)", () => {
    const partage = { x: 1 };
    expect(pyJsonDumps([partage, partage], { separators: [",", ":"] })).toBe('[{"x":1},{"x":1}]');
  });
});
