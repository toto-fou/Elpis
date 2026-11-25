// SPDX-License-Identifier: MIT
/** frontend/test/css/classes-statiques.test.ts — gardes statiques du CSS et des pages : aucune classe Tailwind composée au runtime, tables de teintes en littéraux, neutres clairs suivant le thème sombre (bridge de tokens ou remap), pages réduites à une coquille. */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";

const FRONT = join(import.meta.dirname, "../..");
const SRC = join(FRONT, "src");
const CSS = join(FRONT, "css", "style.css");
const PAGES = ["index.html", "admin.html"] as const;
const NEUTRES = ["slate", "gray", "zinc", "neutral", "stone"];
const PREFIXES_COULEUR = [
  "bg",
  "text",
  "ring",
  "border",
  "from",
  "to",
  "via",
  "fill",
  "stroke",
  "shadow",
  "divide",
  "outline",
  "accent",
  "decoration",
  "placeholder",
];
const TABLES_LITTERALES: readonly [string, string][] = [
  ["KV_TONES", "src/features/chat/modeles/modeles.ts"],
  ["MCP_CAT_STYLES", "src/features/chat/coeur/formats.ts"],
  ["SANDBOX_TONES", "src/features/reglages/sandbox.ts"],
  ["HEADER_ICON", "src/features/chat/composeur/slash.ts"],
];
// Nuances claires seules : au-delà, la couleur est déjà sombre.
const NUANCE_CLAIRE_MAX = 300;
// Variantes d'opacité neutres sans remap sombre : dette nommée, figée pour qu'aucune nouvelle ne s'y ajoute en silence.
const OPACITES_SANS_REMAP_CONNUES = new Set(["bg-slate-100/70", "bg-slate-100/80"]);
// `text-*` clair est exclu : un texte clair se pose sur un fond volontairement sombre.
const FAMILLES_VERIFIEES = ["bg", "border", "ring"];
const ENTREES: Record<(typeof PAGES)[number], [string, string]> = {
  "index.html": ["main", "App"],
  "admin.html": ["admin", "AppConsole"],
};

const lire = (p: string): string => readFileSync(p, "utf8");

/** Retire les commentaires // et /* *\/ : un commentaire qui décrit le piège ne doit pas le déclencher. */
function sansCommentaires(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/(?<![:'"`])\/\/[^\n'"`]*$/gm, "");
}

function fichiersSource(): string[] {
  return (readdirSync(SRC, { recursive: true, encoding: "utf8" }) as string[])
    .filter((f) => /\.(ts|vue)$/.test(f))
    .sort()
    .map((f) => join(SRC, f))
    .filter((p) => statSync(p).isFile());
}

describe("aucune classe Tailwind composée à la volée", () => {
  it("ni concaténation ni interpolation de nom de classe", () => {
    const prefixes = PREFIXES_COULEUR.join("|");
    const motifs = [
      new RegExp(`['"\`](?:${prefixes})-['"\`]\\s*\\+`),
      new RegExp(`[\`'"](?:${prefixes})-\\$\\{`),
      /\$\{[^}]+\}-(?:50|[1-9]00)(?![\w-])/,
      /\+\s*['"`]-(?:50|[1-9]00)['"`]/,
    ];
    const fautifs: string[] = [];
    for (const f of fichiersSource()) {
      sansCommentaires(lire(f))
        .split("\n")
        .forEach((ligne, i) => {
          if (motifs.some((m) => m.test(ligne)))
            fautifs.push(`${relative(FRONT, f)}:${i + 1} — ${ligne.trim().slice(0, 120)}`);
        });
    }
    expect(
      fautifs,
      "la feuille est précompilée : écrire la classe en toutes lettres (KV_TONES, MCP_CAT_STYLES, SANDBOX_TONES)",
    ).toEqual([]);
  });

  it.each(TABLES_LITTERALES)("%s est toujours déclarée dans %s", (nom, fichier) => {
    const src = lire(join(FRONT, fichier));
    expect(src).toMatch(new RegExp(`\\b(?:const|var|let)\\s+${nom}\\s*(?::[^=]+)?=`));
  });

  it("les valeurs de KV_TONES sont des classes complètes", () => {
    const src = lire(join(SRC, "features", "chat", "modeles", "modeles.ts"));
    const debut = src.indexOf("KV_TONES");
    const bloc = src.slice(debut, src.indexOf("}", src.indexOf("{", debut)) + 1);
    const classes = [...bloc.matchAll(/['"]([a-z-]+(?:-\d+)?(?:\/\d+)?)['"]/g)].map((m) => m[1] ?? "");
    const completes = classes.filter((c) => new RegExp(`^(?:${PREFIXES_COULEUR.join("|")})-`).test(c));
    expect(completes.length, bloc).toBeGreaterThan(0);
    for (const c of completes) expect(c, "fragment, pas une classe complète").toMatch(/-\d+(?:\/\d+)?$/);
  });
});

describe("remaps du mode sombre", () => {
  let couvertes: Set<string>;
  let sources: string;

  beforeAll(() => {
    const css = lire(CSS);
    couvertes = new Set<string>();
    for (const m of css.matchAll(/body\s+\.([A-Za-z0-9\\/_.:-]+)\s*\{([^}]*)\}/g)) {
      if ((m[2] ?? "").includes("var(--")) couvertes.add((m[1] ?? "").replaceAll("\\", ""));
    }
    for (const m of css.matchAll(/body\.elpis-dark-surface\s+\.([A-Za-z0-9\\/_.:-]+)/g))
      couvertes.add((m[1] ?? "").replaceAll("\\", ""));
    sources = [...fichiersSource(), ...PAGES.map((p) => join(FRONT, p))]
      .filter((f) => existsSync(f))
      .map(lire)
      .join("\n");
  });

  function neutresUtilises(prefixe: string): [string, number, boolean][] {
    const motif = new RegExp(
      `(?<![\\w-])(?:[a-z-]+:)*(${prefixe}-(?:${NEUTRES.join("|")})-(\\d+)(/\\d+)?)(?![\\w-])`,
      "g",
    );
    const trouvees = new Map<string, [string, number, boolean]>();
    for (const m of sources.matchAll(motif)) {
      const entree: [string, number, boolean] = [m[1] ?? "", Number(m[2]), Boolean(m[3])];
      trouvees.set(entree.join("|"), entree);
    }
    return [...trouvees.values()];
  }

  it.each(FAMILLES_VERIFIEES)("%s : les neutres clairs pleins suivent le thème", (prefixe) => {
    const manquants = neutresUtilises(prefixe)
      .filter(([c, nuance, opacite]) => nuance <= NUANCE_CLAIRE_MAX && !opacite && !couvertes.has(c))
      .map(([c]) => c)
      .sort();
    expect(manquants, "ajouter la classe au bridge de tokens ou une règle body.elpis-dark-surface").toEqual(
      [],
    );
  });

  it.each(FAMILLES_VERIFIEES)("%s : aucune nouvelle variante d'opacité neutre sans remap", (prefixe) => {
    const nouvelles = neutresUtilises(prefixe)
      .filter(
        ([c, nuance, opacite]) =>
          nuance <= NUANCE_CLAIRE_MAX && opacite && !couvertes.has(c) && !OPACITES_SANS_REMAP_CONNUES.has(c),
      )
      .map(([c]) => c)
      .sort();
    expect(nouvelles).toEqual([]);
  });

  it("la liste des opacités tolérées ne contient pas de classe morte", () => {
    const utilisees = new Set(FAMILLES_VERIFIEES.flatMap((p) => neutresUtilises(p).map(([c]) => c)));
    const obsoletes = [...OPACITES_SANS_REMAP_CONNUES]
      .filter((c) => couvertes.has(c) || !utilisees.has(c))
      .sort();
    expect(obsoletes).toEqual([]);
  });

  it("le marqueur de surface sombre posé par les réglages est celui des remaps", () => {
    expect(lire(join(SRC, "features", "reglages", "habillage.ts"))).toContain("elpis-dark-surface");
    expect(lire(CSS)).toContain("elpis-dark-surface");
  });
});

describe.each(PAGES)("page %s", (page) => {
  const html = (): string => lire(join(FRONT, page));

  it("ni script, ni style, ni attribut style= ou on…=, ni @include", () => {
    expect(html()).not.toMatch(/<script\b/i);
    expect(html()).not.toMatch(/<style\b/i);
    expect(html()).not.toMatch(/\sstyle\s*=/i);
    expect(html()).not.toMatch(/\son[a-z]+\s*=/i);
    expect(html()).not.toContain("@include");
  });

  it("le diagnostic précède l'application", () => {
    const [entree] = ENTREES[page];
    const diag = html().indexOf("<!-- @entree diagnostic -->");
    const app = html().indexOf(`<!-- @entree ${entree} -->`);
    expect(diag).toBeGreaterThanOrEqual(0);
    expect(diag).toBeLessThan(app);
    expect(html()).toContain('id="app"');
    expect(html()).toContain("v-cloak");
  });

  it("l'entrée monte une racine précompilée qui crée la racine commune", () => {
    const [entree, racine] = ENTREES[page];
    const src = lire(join(SRC, "entries", `${entree}.ts`));
    expect(src).toContain(`import ${racine} from "../components/racine/${racine}.vue";`);
    expect(src).toContain(`createApp(${racine}).mount("#app")`);
    expect(lire(join(SRC, "components", "racine", `${racine}.vue`))).toContain("creerRacine(");
    expect(existsSync(join(FRONT, "js")), "frontend/js/ est revenu").toBe(false);
    expect(existsSync(join(FRONT, "includes")), "frontend/includes/ est revenu").toBe(false);
  });
});
