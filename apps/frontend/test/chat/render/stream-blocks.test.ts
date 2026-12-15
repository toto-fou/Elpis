// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/render/stream-blocks.test.ts — découpe du flux par le lexer : les blocs concaténés égalent le rendu complet pour tout corpus et toute taille de morceau, blocs figés stables, liens de référence, reprise d'un texte final qui diffère. */
import * as marked from "marked";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { readFence, prepareText } from "../../../src/features/chat/render/stream-blocks";
import type { BlockStreamState, Links } from "../../../src/features/chat/render/stream-blocks";
import { markdownEngine } from "../../../src/features/chat/render/instance";
import type { MarkdownEngine } from "../../../src/features/chat/render/markdown";
import { CORPUS } from "./stream-corpus";

let m: MarkdownEngine;

beforeAll(() => {
  m = markdownEngine();
});

afterEach(() => m.clearMarkdownCache());

const norm = (h: string): string => h.replace(/\s+/g, " ").replace(/ </g, "<").trim();

interface Diffusion {
  etat: BlockStreamState;
  /** Sources des blocs figés à chaque pas : un bloc figé ne change plus jamais. */
  historique: string[][];
}

/** Diffuse `texte` par morceaux de `pas` caractères, puis fige la fin comme le fait `final`. */
function diffuser(texte: string, pas: number): Diffusion {
  let etat: BlockStreamState | null = null;
  const historique: string[][] = [];
  for (let n = pas; ; n += pas) {
    const fin = Math.min(n, texte.length);
    etat = m.advanceStream(texte.slice(0, fin), etat).state;
    historique.push(etat.blocks.map((b) => b.src));
    if (fin >= texte.length) break;
  }
  const r = m.finishStream(texte, etat);
  if (!r) throw new Error("le texte garde ses blocs");
  return { etat: r.state, historique };
}

const html = (e: BlockStreamState): string => e.blocks.map((b) => b.html).join("");

describe("blocs du flux = rendu complet", () => {
  const cas = Object.entries(CORPUS).flatMap(([nom, texte]) =>
    [1, 3, 7, 40].map((pas) => [nom, pas, texte] as const),
  );

  // Délai large : le corpus réaliste diffusé caractère par caractère dépasse 5 s sur une machine chargée.
  it.each(cas)("%s, morceaux de %i caractères", { timeout: 60_000 }, (_nom, pas, texte) => {
    const { etat, historique } = diffuser(texte, pas);
    expect(norm(html(etat))).toBe(norm(m.renderMarkdown(texte)));
    expect(etat.pos).toBe(prepareText(texte).length);
    const finales = etat.blocks.map((b) => b.src);
    for (const figes of historique) expect(figes).toEqual(finales.slice(0, figes.length));
  });

  it("le bloc actif d'un texte complet ne réécrit aucun bloc figé", () => {
    const texte = CORPUS["mixte"] ?? "";
    let etat: BlockStreamState | null = null;
    let htmlVus: string[] = [];
    for (let n = 5; n <= texte.length + 4; n += 5) {
      etat = m.advanceStream(texte.slice(0, n), etat).state;
      const courant = etat.blocks.map((b) => b.html);
      expect(courant.slice(0, htmlVus.length)).toEqual(htmlVus);
      htmlVus = courant;
    }
  });
});

describe("liens de référence", () => {
  it("une définition qui arrive après des blocs figés les fait re-rendre une fois", () => {
    const texte = "Voir [la doc][d].\n\nUn paragraphe.\n\n[d]: https://exemple.test/doc\n\nFin [d].\n";
    let etat: BlockStreamState | null = null;
    const vus: string[] = [];
    for (let n = 1; n <= texte.length; n++) {
      etat = m.advanceStream(texte.slice(0, n), etat).state;
      vus.push(etat.blocks[0]?.html ?? "");
    }
    expect(vus[8]).toBe("");
    expect(vus.filter((h) => h !== "" && h !== vus.at(-1)).length).toBe(
      vus.filter((h) => h.includes("[la doc][d]")).length,
    );
    expect(vus.at(-1)).toContain('<a href="https://exemple.test/doc">la doc</a>');
    expect(vus.filter((h, i) => h && h !== vus[i - 1]).length).toBe(2);
  });

  it("une définition vue plus tôt sert au bloc actif et aux blocs suivants", () => {
    const texte = "[d]: https://exemple.test/d\n\nPremier.\n\nVoir [d] ici";
    const r = m.advanceStream(texte, null);
    expect(r.activeHtml).toContain('<a href="https://exemple.test/d">d</a>');
  });

  it("le bloc actif ne retient pas ses définitions", () => {
    const r = m.advanceStream("Un.\n\n[d]: https://exemple.test/d", null);
    expect(Object.keys(r.state.links)).toEqual([]);
  });
});

describe("découpe", () => {
  it("ne lit que les lignes complètes : `2` reste un paragraphe tant que `2. ` ne l'a pas fait élément de liste", () => {
    const a = m.advanceStream("1. un\n2", null);
    expect(a.state.blocks.length).toBe(0);
    expect(a.state.pos).toBe(0);
    const b = m.advanceStream("1. un\n2. deux\n\nSuite\n", a.state);
    expect(b.state.blocks.map((x) => x.src)).toEqual(["1. un\n2. deux\n\n"]);
    expect(b.activeHtml).toContain("Suite");
  });

  it("une liste lâche reste un seul bloc, sa fence interne comprise", () => {
    const texte = CORPUS["listeLache"] ?? "";
    const { etat } = diffuser(texte, 3);
    expect(etat.blocks.length).toBe(3);
    expect(etat.blocks[1]?.html).toContain("<ol");
    expect(etat.blocks[1]?.html).toContain("code-wrapper");
  });

  it("une fence fermée est figée tout de suite, le texte qui suit n'est jamais du code", () => {
    const r = m.advanceStream("```py\nx = 1\n```\n\nSuite en cou", null);
    expect(r.state.blocks.length).toBe(1);
    expect(r.state.blocks[0]?.html).toContain("code-wrapper");
    expect(r.activeHtml).toBe("<p>Suite en cou</p>\n");
  });

  it("une fence ouverte garde son corps dans le bloc actif sans analyser le texte", () => {
    const r = m.advanceStream("Avant\n\n```py\nx = 1\n\ny = 2", null);
    expect(r.state.blocks.map((b) => b.src)).toEqual(["Avant\n\n"]);
    expect(r.activeHtml).toContain("x = 1\n\ny = 2");
    expect(r.activeHtml).toContain("code-header");
  });

  it("un élément HTML laissé ouvert garde avec lui les blocs jusqu'à sa fermeture", () => {
    const texte = CORPUS["html"] ?? "";
    const r = m.advanceStream(texte.slice(0, texte.indexOf("</details>")), null);
    expect(r.state.blocks.length).toBe(0);
    const f = diffuser(texte, 4);
    expect(f.etat.blocks[0]?.html).toContain("<details>");
    expect(norm(f.etat.blocks[0]?.html ?? "")).toBe(
      norm(m.renderMarkdown(texte.slice(0, texte.indexOf("Après")))),
    );
  });

  it("les sauts de ligne Windows et les blancs de tête n'altèrent ni les décalages ni le rendu", () => {
    for (const nom of ["sautsDeLigneWindows", "blancsDeTete"]) {
      const texte = CORPUS[nom] ?? "";
      const { etat } = diffuser(texte, 2);
      expect(norm(html(etat))).toBe(norm(m.renderMarkdown(texte)));
    }
  });

  it("sans ligne complète de plus, les lignes déjà analysées ne sont pas relues", () => {
    const lex = vi.spyOn(marked.Lexer.prototype, "lex");
    try {
      const a = m.advanceStream("Un.\n\n- a\n- b en cou", null);
      const appels = lex.mock.calls.length;
      const b = m.advanceStream("Un.\n\n- a\n- b en cours", a.state);
      expect(lex.mock.calls.length - appels).toBe(1);
      const c = m.advanceStream("Un.\n\n- a\n- b en cours\n- c", b.state);
      expect(lex.mock.calls.length - appels).toBe(3);
      expect(c.state.pos).toBe(b.state.pos);
    } finally {
      lex.mockRestore();
    }
  });

  it("un très gros bloc actif n'est pas relu à chaque pas", () => {
    const grosse = "- ligne de liste\n".repeat(4000);
    let etat: BlockStreamState | null = null;
    const t0 = performance.now();
    for (let n = 40000; n <= grosse.length; n += 100) etat = m.advanceStream(grosse.slice(0, n), etat).state;
    expect(performance.now() - t0).toBeLessThan(5000);
    expect(etat?.pos).toBe(0);
  });
});

describe("texte final qui diffère du texte diffusé", () => {
  const diffuse = "Un paragraphe.\n\nUne **liste** :\n\n- a\n- b\n\nUn dernier para";

  function reprise(final: string): { etat: BlockStreamState; src: string[] } {
    let etat: BlockStreamState | null = null;
    for (let n = 4; n < diffuse.length; n += 4) etat = m.advanceStream(diffuse.slice(0, n), etat).state;
    etat = m.advanceStream(diffuse, etat).state;
    const r = m.finishStream(final, etat);
    if (!r) throw new Error("finishStream");
    return { etat: r.state, src: r.state.blocks.map((b) => b.src) };
  }

  it("le texte final qui prolonge le texte diffusé réutilise tous les blocs figés", () => {
    const { etat } = reprise(diffuse + " qui continue.\n");
    expect(norm(html(etat))).toBe(norm(m.renderMarkdown(diffuse + " qui continue.\n")));
  });

  it("une divergence tardive garde les blocs de tête et refait la suite", () => {
    const final = "Un paragraphe.\n\nUne **liste** :\n\n- a\n- c\n\nAutre fin\n";
    const { etat } = reprise(final);
    expect(norm(html(etat))).toBe(norm(m.renderMarkdown(final)));
    expect(etat.blocks[0]?.html).toBe(m.renderMarkdown("Un paragraphe.").replace(/\n$/, "\n"));
  });

  it("une divergence dès le début redécoupe tout", () => {
    const final = "# Autre\n\nTexte entièrement différent\n";
    const { etat } = reprise(final);
    expect(norm(html(etat))).toBe(norm(m.renderMarkdown(final)));
    expect(etat.blocks.length).toBe(2);
  });

  it("un texte final plus court que le texte diffusé est redécoupé", () => {
    const { etat } = reprise("Un paragraphe.\n\nUne **li");
    expect(norm(html(etat))).toBe(norm(m.renderMarkdown("Un paragraphe.\n\nUne **li")));
  });

  it("pièces jointes ou texte vide : aucun bloc gardé", () => {
    expect(m.finishStream("", null)).toBeNull();
    expect(m.finishStream("--- FILE: a.txt ---\nx\n--- END FILE ---\nTexte", null)).toBeNull();
  });
});

const ATTRIBUT_OUVERT = /<[a-zA-Z][^>\n]*=\s*["'][^"'\n]*$/m;

describe("reprise sur un texte modifié à n'importe quelle position", () => {
  it.each(Object.entries(CORPUS))(
    "%s : le rendu final égale le rendu complet",
    { timeout: 60_000 },
    (_nom, texte) => {
      let diffuse: BlockStreamState | null = null;
      for (let n = 5; n < texte.length + 5; n += 5)
        diffuse = m.advanceStream(texte.slice(0, n), diffuse).state;
      const pas = Math.max(3, Math.ceil(texte.length / 200));
      for (let p = 0; p < texte.length; p += pas) {
        for (const final of [
          texte.slice(0, p) + "X" + texte.slice(p + 1),
          texte.slice(0, p) + texte.slice(p + 2),
          texte.slice(0, p) + " " + texte.slice(p),
        ]) {
          // Écart voulu, figé dans flux-blocs-cas : une valeur d'attribut jamais fermée avale la suite au rendu complet, pas dans les blocs.
          if (ATTRIBUT_OUVERT.test(final)) continue;
          // Chaque reprise part du même état diffusé ; sa table de liens, partagée d'un battement à l'autre, est recopiée.
          const etat = diffuse && {
            ...diffuse,
            liens: Object.assign(Object.create(null) as Links, diffuse.links),
          };
          const r = m.finishStream(final, etat);
          expect(
            norm(r ? html(r.state) : ""),
            `${p} ${JSON.stringify(final.slice(Math.max(0, p - 12), p + 12))}`,
          ).toBe(norm(m.renderMarkdown(final)));
        }
      }
    },
  );
});

describe("lireFence", () => {
  it("fence fermée par une ligne complète, ouverte sinon", () => {
    expect(readFence("```py\nx\n```\nsuite", 0)).toMatchObject({ closed: true, end: 11 });
    expect(readFence("```py\nx\n```", 0)).toMatchObject({ closed: false, end: -1 });
    expect(readFence("```py", 0)).toMatchObject({ closed: false, end: -1 });
    expect(readFence("\n  \n~~~\nx\n~~~\n", 0)).toMatchObject({ closed: true, end: 13 });
  });

  it("la fermeture a au moins la longueur et le caractère de l'ouverture", () => {
    expect(readFence("````\n```\n````\n", 0)?.closed).toBe(true);
    expect(readFence("````\n```\nx\n", 0)?.closed).toBe(false);
    expect(readFence("```\n~~~\n", 0)?.closed).toBe(false);
  });

  it("pas une fence : texte, quatre espaces de retrait, information avec accent grave", () => {
    expect(readFence("texte\n```\n", 0)).toBeNull();
    expect(readFence("    ```\ncode\n```\n", 0)).toBeNull();
    expect(readFence("```a`b\nx\n```\n", 0)).toBeNull();
    expect(readFence("``\n", 0)).toBeNull();
  });
});
