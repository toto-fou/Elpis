// SPDX-License-Identifier: MIT
/** frontend/test/css/utilitaires-arbitraires.test.ts — la feuille Tailwind précompilée couvre les utilitaires à valeur arbitraire écrits dans le markup (l'extraction statique les ratait : classes sans effet, en silence) ; régénérer : node tools/generate_tailwind_css.mts. */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";

const RACINE = join(import.meta.dirname, "../..");
const FEUILLE = join(RACINE, "css", "style.tailwind.css");

// Attribut class STATIQUE seulement : `:class` et `v-bind:class` portent une expression JS.
const ATTR_CLASS = /(?<![:\w-])class\s*=\s*"([^"]*)"/g;
const EST_ARBITRAIRE = /^[A-Za-z0-9:/_-]+-\[[^[\]]*\]$/;
// Sélecteur de classe de la feuille : identifiants et échappements CSS ; le lookbehind écarte les décimaux (`0.15s`).
const SELECTEUR = /(?<![0-9])\.((?:\\[0-9a-fA-F]{1,6}[ ]?|\\.|[A-Za-z0-9_-])+)/g;
// Filtre d'extraction d'origine, celui qui laissait passer la régression.
const ANCIEN_FILTRE = /^[a-z0-9!:./[\]#%@-]+$/;

function desechapper(ident: string): string {
  return ident.replace(
    /\\(?:([0-9a-fA-F]{1,6}) ?|(.))/g,
    (_m, hexa: string | undefined, car: string | undefined) =>
      hexa ? String.fromCodePoint(parseInt(hexa, 16)) : (car ?? ""),
  );
}

function sources(): string[] {
  return (readdirSync(RACINE, { recursive: true, encoding: "utf8" }) as string[])
    .filter((f) => !/(^|[\\/])(vendor|dist|node_modules)[\\/]/.test(f))
    .filter((f) => /\.(html|js|vue|ts)$/.test(f))
    .map((f) => join(RACINE, f))
    .filter((p) => statSync(p).isFile());
}

function utilitairesArbitraires(): Map<string, string[]> {
  const trouves = new Map<string, string[]>();
  for (const f of sources()) {
    for (const m of readFileSync(f, "utf8").matchAll(ATTR_CLASS)) {
      for (const jeton of (m[1] ?? "").split(/\s+/)) {
        if (jeton.includes("[") && EST_ARBITRAIRE.test(jeton)) {
          trouves.set(jeton, [...(trouves.get(jeton) ?? []), relative(RACINE, f)]);
        }
      }
    }
  }
  return trouves;
}

let compilees: Set<string>;
let arbitraires: Map<string, string[]>;

beforeAll(() => {
  const css = readFileSync(FEUILLE, "utf8");
  compilees = new Set([...css.matchAll(SELECTEUR)].map((m) => desechapper(m[1] ?? "")));
  arbitraires = utilitairesArbitraires();
});

describe("feuille Tailwind précompilée", () => {
  it("existe et n'est pas vide", () => {
    expect(existsSync(FEUILLE), `${FEUILLE} manquant : node tools/generate_tailwind_css.mts`).toBe(true);
    expect(statSync(FEUILLE).size).toBeGreaterThan(20_000);
  });

  it("le markup emploie bien des valeurs arbitraires (garde-fou de l'extraction)", () => {
    expect(arbitraires.size).toBeGreaterThanOrEqual(20);
  });

  it("chaque utilitaire arbitraire du markup est compilé", () => {
    const manquants = [...arbitraires]
      .filter(([cls]) => !compilees.has(cls))
      .map(([cls, f]) => `${cls} (ex. ${f[0]})`);
    expect(
      manquants,
      "écrits dans le markup mais absents de la feuille : sans effet. Régénérer : node tools/generate_tailwind_css.mts",
    ).toEqual([]);
  });

  it("les formes que l'ancien filtre rejetait sont présentes puis compilées", () => {
    const formes = [...arbitraires.keys()].filter((c) => !ANCIEN_FILTRE.test(c));
    expect(formes.length, "le garde-fou anti-régression ne mord plus").toBeGreaterThanOrEqual(8);
    expect(formes.filter((c) => !compilees.has(c))).toEqual([]);
  });

  it("chaque animation arbitraire référencée a ses @keyframes", () => {
    const style = join(RACINE, "css", "style.css");
    const tout = [FEUILLE, style]
      .filter((f) => existsSync(f))
      .map((f) => readFileSync(f, "utf8"))
      .join("\n");
    const definies = new Set([...tout.matchAll(/@keyframes\s+([A-Za-z0-9_-]+)/g)].map((m) => m[1]));
    const referencees = new Set(
      [...[...arbitraires.keys()].join(" ").matchAll(/animate-\[([A-Za-z][A-Za-z0-9_-]*)_/g)].map(
        (m) => m[1],
      ),
    );
    expect(referencees.size, "aucune animation arbitraire trouvée dans le markup").toBeGreaterThan(0);
    expect([...referencees].filter((n) => !definies.has(n))).toEqual([]);
  });
});
