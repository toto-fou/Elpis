// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/render/stream-blocks-cases.test.ts — cas limites de la découpe du flux : définitions de liens, texte terminé puis prolongé, blocs figés stables, grandes régions, gros bloc actif. */
import * as marked from "marked";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { readFence } from "../../../src/features/chat/render/stream-blocks";
import type { BlockStreamState } from "../../../src/features/chat/render/stream-blocks";
import { markdownEngine } from "../../../src/features/chat/render/instance";
import type { MarkdownEngine } from "../../../src/features/chat/render/markdown";

let m: MarkdownEngine;

beforeAll(() => {
  m = markdownEngine();
});

afterEach(() => m.clearMarkdownCache());

const norm = (h: string): string => h.replace(/\s+/g, " ").replace(/ </g, "<").trim();
const html = (e: BlockStreamState): string => e.blocks.map((b) => b.html).join("");

function diffuser(texte: string, pas: number, etat: BlockStreamState | null = null): BlockStreamState | null {
  let e = etat;
  for (let n = Math.min(pas, texte.length); ; n = Math.min(n + pas, texte.length)) {
    e = m.advanceStream(texte.slice(0, n), e).state;
    if (n >= texte.length) return e;
  }
}

/** HTML des blocs une fois `final` reçu avec `final`, après la diffusion de `diffuse`. */
function finir(diffuse: string, final: string, pas = 3): string {
  const r = m.finishStream(final, diffuser(diffuse, pas));
  return r ? norm(html(r.state)) : "";
}

describe("définitions de liens de référence", () => {
  it("une définition en tête de message sert encore après une reprise", () => {
    const diffuse = "[d]: https://exemple.test/d\n\nVoir [d].\n\nDeux.\n\nTrois fin";
    const final = "[d]: https://exemple.test/d\n\nVoir [d].\n\nDeux.\n\nTrois FIN\n";
    expect(finir(diffuse, final)).toBe(norm(m.renderMarkdown(final)));
    expect(finir(diffuse, final)).toContain('<a href="https://exemple.test/d">d</a>');
  });

  it("une définition juste après une fence sert encore après une reprise", () => {
    const diffuse = "```\nx\n```\n\n[d]: https://exemple.test/d\n\nVoir [d].\n\nDeux.\n\nTrois fin";
    const final = diffuse.slice(0, -3) + "FIN\n";
    expect(finir(diffuse, final)).toBe(norm(m.renderMarkdown(final)));
  });

  it("un titre de définition sur la ligne suivante n'est ni perdu ni rendu en paragraphe", () => {
    const texte = '[d]: https://exemple.test/d\n"Le titre"\n\nVoir [d].\n';
    expect(finir(texte, texte, 1)).toBe(norm(m.renderMarkdown(texte)));
    expect(finir(texte, texte, 1)).toContain('title="Le titre"');
  });

  it("une définition ne re-rend que les blocs qui citent son étiquette, une fois", () => {
    let texte = "";
    for (let k = 0; k < 30; k++) texte += `Phrase ${k} appuyée par [s${k % 3}].\n\n`;
    const corps = texte;
    texte +=
      "[s0]: https://exemple.test/0\n[s1]: https://exemple.test/1\n[s2]: https://exemple.test/2\n\nFin.\n";
    let etat = diffuser(corps, 7);
    const rendu = vi.spyOn(marked.Parser, "parse");
    let appels = 0;
    try {
      for (let n = corps.length + 7; n < texte.length + 7; n += 7) {
        etat = m.advanceStream(texte.slice(0, Math.min(n, texte.length)), etat).state;
        appels++;
      }
      // Un rendu du bloc actif par appel, le dernier paragraphe figé, puis chaque bloc cité une fois.
      expect(rendu.mock.calls.length - appels).toBeLessThanOrEqual(30 + 2);
    } finally {
      rendu.mockRestore();
    }
    const fin = m.finishStream(texte, etat);
    expect(norm(fin ? html(fin.state) : "")).toBe(norm(m.renderMarkdown(texte)));
  });

  it("un bloc qui ne cite aucune étiquette nouvelle garde son objet", () => {
    const texte = "Sans renvoi.\n\nAvec [x] et [y].\n\n[x]: https://exemple.test/x\n\nFin.\n";
    const avant = diffuser(texte.slice(0, texte.indexOf("[x]:")), 4);
    const apres = m.advanceStream(texte, avant).state;
    expect(apres.blocks[0]).toBe(avant?.blocks[0]);
    expect(apres.blocks[1]?.html).toContain('<a href="https://exemple.test/x">x</a>');
  });
});

describe("texte terminé puis prolongé (Continuer après Stop ou troncature)", () => {
  // Le message arrêté garde l'état de `terminerFlux` ; la suite prolonge son texte par morceaux.
  function continuer(coupe: string, complet: string): string {
    let etat = m.finishStream(coupe, diffuser(coupe, 3))?.state ?? null;
    for (let n = coupe.length + 3; n < complet.length; n += 3)
      etat = m.advanceStream(complet.slice(0, n), etat).state;
    const r = m.finishStream(complet, etat);
    return r ? norm(html(r.state)) : "";
  }

  it("une phrase coupée au milieu d'un mot reste un seul paragraphe", () => {
    const complet = "Intro.\n\nVoici le début de la réponse complète.\n\nFin.\n";
    expect(continuer("Intro.\n\nVoici le début de la répo", complet)).toBe(norm(m.renderMarkdown(complet)));
  });

  it("une fence coupée se poursuit, le texte qui suit n'est pas du code", () => {
    const complet = "Texte\n\n```py\nx = 1\ny = 2\n```\n\nAprès le code, du **texte**.\n\nFin.\n";
    expect(continuer("Texte\n\n```py\nx = 1\n", complet)).toBe(norm(m.renderMarkdown(complet)));
  });

  it("terminer deux fois le même texte rend le même HTML", () => {
    const texte = "Un.\n\n- a\n- b\n\nFin";
    const a = m.finishStream(texte, diffuser(texte, 2));
    const b = m.finishStream(texte, a?.state ?? null);
    expect(html(b?.state ?? a!.state)).toBe(html(a!.state));
  });
});

describe("blocs figés stables", () => {
  it("un tableau qui interrompt un paragraphe décide du paragraphe jusqu'à sa deuxième ligne", () => {
    const diffuse = "Para\n| a | b |\n|---|---|\n| 1 | 2 |\n\nFin du texte";
    const final = "Para\n| a | b |\nplus une ligne\n| 1 | 2 |\n\nFin du texte\n";
    expect(finir(diffuse, final)).toBe(norm(m.renderMarkdown(final)));
  });

  it.each([
    ["règle", "Un\n***\n===\n"],
    ["puce en retrait", "Para\n  - puce\nsuite\n---\n"],
    ["balise", "Texte\n<summary>R</summary>\n=====\n"],
  ])("un soulignement qui arrive plus tard fait un titre comme dans le rendu complet (%s)", (_n, texte) => {
    expect(finir(texte, texte, 1)).toBe(norm(m.renderMarkdown(texte)));
  });

  it("un paragraphe suivi d'une fence ou d'une liste est figé tout de suite", () => {
    expect(m.advanceStream("Voici le code :\n```py\nx", null).state.blocks.length).toBe(1);
    expect(m.advanceStream("Intro :\n- a\n- b", null).state.blocks.length).toBe(1);
  });

  it("une citation dont marked réécrit le texte brut n'arrête pas la découpe", () => {
    const texte = "> - puce citée\n10) dix\n\nUn.\n\nDeux.\n\nTrois";
    expect(m.advanceStream(texte, null).state.blocks.length).toBe(2);
    expect(finir(texte, texte)).toBe(norm(m.renderMarkdown(texte)));
  });

  it.each([
    ["fence ouverte en dernière ligne", "Voici le code :\n```\n"],
    ["puce vide en dernière ligne", "Liste :\n\n- "],
  ])("le saut de ligne final compte comme dans le rendu complet (%s)", (_n, texte) => {
    expect(finir(texte, texte, 1)).toBe(norm(m.renderMarkdown(texte)));
  });
});

describe("écarts voulus avec le rendu complet", () => {
  it("une valeur d'attribut jamais fermée n'avale pas la suite du message dans les blocs", () => {
    const texte = '<div class=">\n\nParagraphe **dans** un div.\n\nHors du div.\n';
    expect(norm(m.renderMarkdown(texte))).toBe("");
    expect(finir(texte, texte)).toContain("Hors du div.");
  });
});

describe("grandes régions", () => {
  it("après une rafale qui finit par une longue liste, la suite se fige dès 20 % de croissance de la région", () => {
    let a = "";
    for (let k = 1; a.length < 60000; k++) a += `Paragraphe ${k} avec un peu de texte pour remplir.\n\n`;
    for (let k = 1; a.length < 100000; k++) a += `- élément ${k} de la longue liste finale\n`;
    let r = m.advanceStream(a, null);
    const figes = r.state.blocks.length;
    let t = a + "\nUn paragraphe après la liste.\n\n";
    for (let k = 0; k < 400; k++) {
      t += "Encore un paragraphe ordinaire.\n\n";
      r = m.advanceStream(t, r.state);
    }
    expect(r.state.blocks.length).toBeGreaterThan(figes + 100);
  });

  it("la fermeture d'une fence ouverte est cherchée à partir de la dernière ligne lue", () => {
    let t = "```py\n";
    let etat: BlockStreamState | null = null;
    for (let k = 0; k < 50; k++) {
      t += `x_${k} = ${k}\n`;
      etat = m.advanceStream(t, etat).state;
      expect(etat.fenceVue).toBe(t.length);
    }
    expect(readFence(t + "```\n", 0, etat?.fenceVue)).toEqual(readFence(t + "```\n", 0));
    expect(m.advanceStream(t + "```\n\nSuite", etat).state.blocks.length).toBe(1);
  });
});

describe("gros bloc actif", () => {
  it("une liste lâche plus longue que la limite de prose garde ses éléments et ses blocs de code", () => {
    let t = "Voici les étapes.\n\n";
    for (let k = 1; t.length < 14000; k++)
      t += `- **Étape ${k}** : installez le paquet.\n\n  \`\`\`bash\n  sudo apt install paquet-${k}\n  \`\`\`\n\n  Ensuite, relancez le service ${k}.\n\n`;
    const r = m.advanceStream(t, null);
    const tpl = document.createElement("template");
    tpl.innerHTML = r.activeHtml;
    const codes = Array.from(tpl.content.querySelectorAll("pre code"), (c) => c.textContent ?? "");
    expect(r.state.blocks.length).toBe(1);
    expect(codes.length).toBeGreaterThan(60);
    expect(codes.some((c) => c.includes("Étape"))).toBe(false);
    expect(tpl.content.querySelectorAll("li").length).toBeGreaterThan(60);
  });

  it("après une rafale qui finit par une longue liste, le bloc actif n'est jamais affiché brut", () => {
    let a = "";
    for (let k = 1; a.length < 60000; k++) a += `Paragraphe ${k} avec un peu de texte pour remplir.\n\n`;
    for (let k = 1; a.length < 100000; k++) a += `- élément ${k} de la longue liste finale\n`;
    let r = m.advanceStream(a, null);
    let t = a + "\nUn paragraphe après la liste.\n\n";
    for (let k = 0; k < 100; k++) {
      t += "Encore un paragraphe ordinaire.\n\n";
      r = m.advanceStream(t, r.state);
      expect(r.activeHtml.startsWith('<div style="white-space:pre-wrap">'), `pas ${k}`).toBe(false);
    }
  });

  it("les morceaux terminés d'un gros bloc actif ne sont rendus qu'une fois", () => {
    let t = "";
    for (let k = 1; t.length < 14000; k++) t += `- élément ${k}\n\n  détail de l'élément ${k}\n\n`;
    m.advanceStream(t, null);
    const rendu = vi.spyOn(marked.Parser, "parse");
    try {
      m.advanceStream(t + "suite", null);
      expect(rendu.mock.calls.length).toBeLessThanOrEqual(3);
    } finally {
      rendu.mockRestore();
    }
  });
});
