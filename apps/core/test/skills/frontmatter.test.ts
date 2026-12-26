// SPDX-License-Identifier: MIT
/** apps/core/test/skills/frontmatter.test.ts — frontmatter parser and Agent Skills validation replayed on the recording; a mapping is an object and a decimal a number in it (`null` for a non-finite decimal), the decimal text is recorded beside it. */
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  frontmatterEnObjet,
  parseFrontmatterBlock,
  parseValue,
  splitFrontmatter,
  strFrontmatter,
} from "../../src/skills/frontmatter";
import { validateDescription, validateFrontmatter, validateName } from "../../src/skills/validation";

interface Vecteurs {
  valeurs: { brut: string; valeur: unknown; texte: string }[];
  blocs: { bloc: string; frontmatter: Record<string, unknown> }[];
  contenus: { contenu: string; frontmatter: Record<string, unknown>; corps: string; validation: string[] }[];
  noms: { nom: string | null; dossier: string | null; erreurs: string[] }[];
  descriptions: { description: string | null; erreurs: string[] }[];
  frontmatters: { frontmatter: Record<string, unknown>; dossier: string | null; erreurs: string[] }[];
}

const v = JSON.parse(
  readFileSync(new URL("../vecteurs/skills-frontmatter.json", import.meta.url), "utf-8"),
) as Vecteurs;

/** A parsed value as the JSON the code writes (a mapping is an object, a decimal a number, a non-finite decimal `null`). */
const enJson = (x: unknown): unknown => JSON.parse(JSON.stringify(frontmatterEnObjet(x)));

/** A recorded object read back as the mappings the parser returns (every object of a frontmatter is a mapping). */
function enMap(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(enMap);
  if (typeof x === "object" && x !== null) return new Map(Object.entries(x).map(([k, y]) => [k, enMap(y)]));
  return x;
}

const entierLike = (k: string): boolean => /^(?:0|[1-9]\d*)$/u.test(k);

/** The parsed mapping equals the recorded object, keys in the recorded order (checked unless a key is a whole number, which an object always lists first). */
function verifierDict(obtenu: unknown, attendu: Record<string, unknown>, contexte: string): void {
  expect(enJson(obtenu), contexte).toEqual(attendu);
  const cles = Object.keys(attendu);
  if (!cles.some(entierLike)) expect([...(obtenu as Map<string, unknown>).keys()], contexte).toEqual(cles);
}

describe("frontmatter : lecture du YAML léger (enregistrement)", () => {
  it("valeurs : textes, nombres (texte des décimaux), booléens, listes et dicts en ligne", () => {
    for (const c of v.valeurs) {
      const obtenu = parseValue(c.brut);
      expect(enJson(obtenu), JSON.stringify(c.brut)).toEqual(c.valeur);
      expect(strFrontmatter(obtenu), JSON.stringify(c.brut)).toBe(c.texte);
    }
  });

  it("blocs : imbrication d'un niveau, commentaires, fins de ligne Unicode, ordre et clés quelconques", () => {
    for (const c of v.blocs)
      verifierDict(parseFrontmatterBlock(c.bloc), c.frontmatter, JSON.stringify(c.bloc));
  });

  it("clés entières : l'ordre d'insertion est gardé par le dict (un objet les rangerait en tête)", () => {
    const fm = parseFrontmatterBlock("b: 1\n2: x\na: 3\n10: y");
    expect([...fm.keys()]).toEqual(["b", "2", "a", "10"]);
  });

  it("fichiers : délimiteurs `---` multiligne, corps sans sauts de ligne de tête", () => {
    for (const c of v.contenus) {
      const [fm, corps] = splitFrontmatter(c.contenu);
      verifierDict(fm, c.frontmatter, JSON.stringify(c.contenu));
      expect(corps, JSON.stringify(c.contenu)).toBe(c.corps);
      expect(validateFrontmatter(fm, { dirName: "dossier" }), JSON.stringify(c.contenu)).toEqual(
        c.validation,
      );
    }
  });
});

describe("validation Agent Skills (enregistrement)", () => {
  it("nom : longueur en unités UTF-16, motif, mots réservés, nom du dossier", () => {
    for (const c of v.noms)
      expect(validateName(c.nom, { dirName: c.dossier }), JSON.stringify([c.nom, c.dossier])).toEqual(
        c.erreurs,
      );
  });

  it("description : requise, bornée, sans chevrons", () => {
    for (const c of v.descriptions)
      expect(validateDescription(c.description), JSON.stringify(c.description)?.slice(0, 40)).toEqual(
        c.erreurs,
      );
  });

  it("frontmatter : texte des valeurs non textuelles, repli sur le nom du dossier", () => {
    for (const c of v.frontmatters)
      expect(
        validateFrontmatter(enMap(c.frontmatter) as Map<string, never>, { dirName: c.dossier }),
        JSON.stringify(c.frontmatter),
      ).toEqual(c.erreurs);
  });
});

describe("comportements des tests pytest", () => {
  it("metadata imbriqué et version entre guillemets", () => {
    const [fm, corps] = splitFrontmatter(
      '---\nname: x\ndescription: d\nmetadata:\n  author: me\n  version: "1.0"\n---\nbody\n',
    );
    expect(fm.get("name")).toBe("x");
    const meta = fm.get("metadata") as Map<string, unknown>;
    expect(meta).toBeInstanceOf(Map);
    expect(meta.get("author")).toBe("me");
    expect(strFrontmatter(meta.get("version"))).toBe("1.0");
    expect(corps.trim()).toBe("body");
  });

  it("un flottant garde son écriture (`version: 1.0` reste « 1.0 »)", () => {
    expect(strFrontmatter(parseValue("1.0"))).toBe("1.0");
    expect(strFrontmatter(parseValue("1e16"))).toBe("1e+16");
    // An inline dict is written as its JSON (Python wrote its repr, `{'a': 1.0, 'b': 'x'}`).
    expect(strFrontmatter(parseValue("{a: 1.0, b: x}"))).toBe('{"a":1,"b":"x"}');
    expect(Number(parseValue("2.5"))).toBe(2.5);
    expect(JSON.stringify({ v: parseValue("2.5") })).toBe('{"v":2.5}');
  });

  it("frontmatter en JSON : Map en objet, flottant en nombre", () => {
    const [fm] = splitFrontmatter("---\nversion: 1.0\nmetadata:\n  a: 2.5\n  b: [x]\n---\n");
    expect(frontmatterEnObjet(fm)).toEqual({ version: 1, metadata: { a: 2.5, b: ["x"] } });
    expect(JSON.stringify(frontmatterEnObjet(fm))).toBe('{"version":1,"metadata":{"a":2.5,"b":["x"]}}');
  });

  it("règles du nom et de la description", () => {
    expect(validateName("pdf-processing", { dirName: "pdf-processing" })).toEqual([]);
    expect(validateName("PDF", { dirName: "PDF" }).length).toBeGreaterThan(0);
    expect(validateName("claude-x", { dirName: "claude-x" }).some((e) => e.includes("reserved word"))).toBe(
      true,
    );
    expect(validateName("foo", { dirName: "bar" }).some((e) => e.includes("folder's name"))).toBe(true);
    expect(validateDescription("x".repeat(1025)).some((e) => e.includes("1024"))).toBe(true);
  });
});
