// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/render/markdown.test.ts — moteur Markdown : purification au rendu partiel et final, découpe incrémentale, cache, coloration différée. */
import * as marked from "marked";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import type { BlockStreamState } from "../../../src/features/chat/render/stream-blocks";
import { markdownEngine, purifier } from "../../../src/features/chat/render/instance";
import { injectCaret } from "../../../src/features/chat/render/markdown";
import type { MarkdownEngine } from "../../../src/features/chat/render/markdown";
import { createPurifier } from "../../../src/features/chat/render/sanitizing";
import { liveRender } from "./live";

let m: MarkdownEngine;
const hljsGlobal = window as unknown as { hljs?: unknown };

beforeAll(() => {
  m = markdownEngine();
});

afterEach(() => {
  delete hljsGlobal.hljs;
  m.clearMarkdownCache();
});

const CHARGES = [
  '<img src=x onerror="alert(1)">',
  "<script>alert(1)</script>",
  '<iframe srcdoc="<b>x</b>"></iframe>',
  "[clic](javascript:alert(1))",
  '<a href="javascript:alert(1)">x</a>',
  '<svg onload="alert(1)"><script>alert(1)</script><circle r="2"/></svg>',
  '<svg><foreignObject><img src=x onerror="alert(1)"></foreignObject></svg>',
  '<math><mtext><table><mglyph><style><img src=x onerror="alert(1)">',
  '<div onclick="alert(1)" onmouseover="alert(1)">x</div>',
  '<form action="https://evil.example"><input name=a></form>',
  "<style>body{display:none}</style>",
];

function sansDanger(html: string): void {
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  const hote = tpl.content;
  expect(hote.querySelector("script, iframe, style, form, object, embed")).toBeNull();
  for (const el of Array.from(hote.querySelectorAll("*"))) {
    for (const at of Array.from(el.attributes)) {
      expect(at.name.startsWith("on"), `${el.tagName} ${at.name}`).toBe(false);
      expect(/^\s*javascript:/i.test(at.value), `${el.tagName} ${at.name}=${at.value}`).toBe(false);
    }
  }
}

describe("purification", () => {
  it.each(CHARGES)("rendu final purifié : %s", (charge) => {
    sansDanger(m.renderMarkdown("Avant\n\n" + charge + "\n\nAprès"));
  });

  it.each(CHARGES)("bloc actif du flux purifié : %s", (charge) => {
    sansDanger(m.renderStreamingActive("Texte " + charge));
    sansDanger((m.finishStream(charge, null)?.state.blocks ?? []).map((b) => b.html).join(""));
    const live = liveRender(m);
    sansDanger(live("a\n\n" + charge + "\n\nb"));
    sansDanger(live("a\n\nb " + charge));
  });

  it.each(CHARGES)("recherche surlignée sans réinjection : %s", (charge) => {
    sansDanger(m.renderMarkdownHighlight("alert " + charge, "alert"));
  });

  it("fence en cours : le corps est échappé, la fermeture forgée ne sort pas du bloc", () => {
    const html = m.renderStreamingActive(
      '```html\n</code></pre><img src=x onerror="alert(1)">\n<script>x</script>',
    );
    expect(html.startsWith('<div class="code-wrapper')).toBe(true);
    expect(html).toContain('<code class="hljs language-html">&lt;/code&gt;&lt;/pre&gt;&lt;img');
    sansDanger(html);
  });

  it("langue de fence forgée échappée", () => {
    const html = m.renderStreamingActive('```"><img/src=x/onerror=alert(1)>\ncode');
    sansDanger(html);
    expect(html).toContain("&quot;&gt;&lt;img");
  });

  it("prose pathologique de plus de 12 000 caractères : texte échappé", () => {
    const html = m.renderStreamingActive("<b>" + "x".repeat(12001) + '<img src=x onerror="alert(1)">');
    expect(html.startsWith('<div style="white-space:pre-wrap">&lt;b&gt;')).toBe(true);
    sansDanger(html);
  });

  it("étiquette de fichier joint échappée", () => {
    const html = m.renderMarkdown(
      "--- FILE: <img src=x onerror=alert(1)>.txt ---\ncontenu\n--- END FILE ---\nTexte",
    );
    expect(html).toContain("ph-paperclip");
    expect(html).not.toContain("contenu");
    sansDanger(html);
  });

  it("image distante remplacée par un lien, image en ligne gardée", () => {
    const html = m.renderMarkdown(
      "![logo](https://tiers.example/p.png?x=secret) ![ok](data:image/png;base64,AAAA)",
    );
    const tpl = document.createElement("template");
    tpl.innerHTML = html;
    const hote = tpl.content;
    expect(hote.querySelector('img[src^="https://tiers"]')).toBeNull();
    const lien = hote.querySelector<HTMLAnchorElement>("a.elpis-ext-img");
    expect(lien?.getAttribute("href")).toBe("https://tiers.example/p.png?x=secret");
    expect(lien?.textContent).toContain("image externe (tiers.example)");
    expect(hote.querySelector('img[src^="data:image/png"]')).not.toBeNull();
  });

  it("image data: d'un autre type que image : retirée, jamais changée en lien", () => {
    const html = m.renderMarkdown('<img src="data:text/html;base64,PHA+eDwvcD4=" alt="piège"> fin');
    const tpl = document.createElement("template");
    tpl.innerHTML = html;
    expect(tpl.content.querySelector('a[href^="data:"], img[src^="data:text"]')).toBeNull();
    expect(tpl.content.textContent).toContain("piège");
  });

  it("lien ouvert dans un autre onglet : jamais d'accès à window.opener", () => {
    const html = m.renderMarkdown('<a href="https://tiers.example/" target="_blank" rel="opener">x</a>');
    const tpl = document.createElement("template");
    tpl.innerHTML = html;
    expect(tpl.content.querySelector("a")?.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("style en ligne : hors SVG, seules les propriétés de présentation restent ; dans un SVG, position fixed ramenée à static", () => {
    const html = m.renderMarkdown(
      '<div style="position: fixed; top:0; color: red; background: url(https://tiers/x.png); font-weight: bold">faux dialogue</div>',
    );
    const tpl = document.createElement("template");
    tpl.innerHTML = html;
    expect(tpl.content.querySelector("div")?.getAttribute("style")).toBe("color:red;font-weight:bold");
    expect(html).not.toMatch(/position|top\s*:|url\(/);
    const svg = m.renderMarkdown(
      '<svg><rect style="position: fixed; fill: red" width="2" height="2"></rect></svg>',
    );
    expect(svg).toContain("position:static");
    expect(svg).not.toMatch(/position\s*:\s*fixed/);
  });

  it("sans DOMPurify : texte échappé, jamais de HTML brut", () => {
    const sans = createPurifier(undefined);
    expect(sans('<img src=x onerror="alert(1)">')).toBe("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(sans(null)).toBe("");
    expect(purifier()("<b>gras</b>")).toBe("<b>gras</b>");
  });
});

describe("blocs figés : purification explicite", () => {
  const bloc = (md: string): string =>
    (m.finishStream(md, null)?.state.blocks ?? []).map((b) => b.html).join("");

  it("le parseur de marked appelé seul laisse passer le HTML dangereux : le crochet ne s'exécute pas", () => {
    const html = marked.Parser.parse(
      marked.Lexer.lex('<script>alert(1)</script>\n\n<img src=x onerror="alert(1)">'),
    );
    expect(html).toContain("<script>");
    expect(html).toContain("onerror");
  });

  it.each(CHARGES)("bloc figé par le flux : %s", (charge) => {
    const texte = "Avant\n\n" + charge + "\n\nAprès\n\nFin";
    const r = m.advanceStream(texte, null);
    expect(r.state.blocks.length).toBe(2);
    for (const b of r.state.blocks) sansDanger(b.html);
    sansDanger(bloc(texte));
    sansDanger(bloc("- liste\n\n  " + charge + "\n\nFin"));
  });

  it("contrôle d'habillage forgé : l'attribut des commandes n'atteint jamais le HTML d'un bloc figé", () => {
    const forge =
      '<button type="button" class="copy-btn" elpis-act="copier">x</button>\n\n<div class="code-wrapper"><div class="copy-sticky"><button elpis-act="apercu">y</button></div></div>';
    const html = bloc(forge + "\n\n```py\nx = 1\n```\n");
    const tpl = document.createElement("template");
    tpl.innerHTML = html;
    expect(tpl.content.querySelectorAll("[elpis-act]").length).toBe(1);
    expect(
      tpl.content.querySelector("[elpis-act]")?.closest(".code-wrapper")?.querySelector("pre"),
    ).not.toBeNull();
  });

  it("lien javascript: et image à gestionnaire retirés d'un bloc figé", () => {
    const html = bloc('[clic](javascript:alert(1)) et <img src=x onerror="alert(1)>" alt="a">\n\nSuite\n');
    sansDanger(html);
    expect(html).not.toMatch(/javascript:/i);
  });

  it("un texte déjà vu repasse par le cache par source, sans nouveau rendu", () => {
    const texte = "Un paragraphe **gras**.\n\nUne liste :\n\n- a\n- b\n\nFin\n";
    m.finishStream(texte, null);
    const taille = m.blockCacheSize;
    expect(taille).toBeGreaterThanOrEqual(2);
    const encore = m.finishStream(texte, null);
    expect(m.blockCacheSize).toBe(taille);
    expect(encore?.state.blocks.map((b) => b.html).join("")).toBe(m.renderMarkdown(texte));
  });

  it("le cache par source ne sert pas un bloc à crochets quand des liens de référence existent", () => {
    m.finishStream("Voir [x].\n\nFin\n", null);
    const avec = m.finishStream("[x]: https://exemple.test/x\n\nVoir [x].\n\nFin\n", null);
    expect(avec?.state.blocks.map((b) => b.html).join("")).toContain(
      '<a href="https://exemple.test/x">x</a>',
    );
  });
});

describe("fence active : fermeture partielle", () => {
  const code = (md: string): string => {
    const tpl = document.createElement("template");
    tpl.innerHTML = m.renderStreamingActive(md);
    return tpl.content.querySelector("pre code")?.textContent ?? "";
  };

  it.each([
    ["```py\nx = 1\n`", "x = 1"],
    ["```py\nx = 1\n``", "x = 1"],
    ["```py\nx = 1\n  ``", "x = 1"],
    ["```py\n``", ""],
    ["~~~\nx = 1\n~", "x = 1"],
    ["~~~\nx = 1\n~~", "x = 1"],
  ])("une dernière ligne de 1 ou 2 caractères de la fence ouvrante est retenue : %j", (md, attendu) => {
    expect(code(md)).toBe(attendu);
  });

  it.each([
    ["```py\nx = 1\n~", "x = 1\n~"],
    ["~~~\nx = 1\n`", "x = 1\n`"],
    ["```py\nx = `y`", "x = `y`"],
    ["```py\nx = 1\n``y", "x = 1\n``y"],
    ["```py\nx = 1\n`` ", "x = 1\n`` "],
    ["```py\n``\nx = 1", "``\nx = 1"],
    ["```py\nx = 1\n.`", "x = 1\n.`"],
  ])("du vrai code n'est jamais masqué : %j", (md, attendu) => {
    expect(code(md)).toBe(attendu);
  });

  it("la fermeture complète reste retirée, la ligne retenue réapparaît dès que la suite la contredit", () => {
    expect(code("```py\nx = 1\n```")).toBe("x = 1");
    expect(code("```py\nx = 1\n``")).toBe("x = 1");
    expect(code("```py\nx = 1\n``a")).toBe("x = 1\n``a");
  });

  it("le bloc ne rétrécit jamais : la ligne du curseur n'est affichée qu'avec son premier caractère", () => {
    const texte = "```py\nx = 1\ny = 2\n```\n";
    const lignes = (md: string): number => code(md).split("\n").length;
    let precedent = 0;
    for (let n = 6; n <= texte.length; n++) {
      const courant = lignes(texte.slice(0, n));
      expect(courant, JSON.stringify(texte.slice(0, n))).toBeGreaterThanOrEqual(precedent);
      precedent = courant;
    }
  });

  it("le bloc figé est le même que le dernier état affiché", () => {
    const texte = "```py\nx = 1\ny = 2\n```\n";
    const fige = (m.finishStream(texte, null)?.state.blocks ?? []).map((b) => b.html).join("");
    expect(m.renderStreamingActive(texte.slice(0, -1)).trim()).toBe(fige.trim());
  });
});

describe("numéro nu sous du texte", () => {
  const actif = (texte: string): string => m.advanceStream(texte, null).activeHtml;

  it("chiffres seuls sur la ligne inachevée : retenus tant que la suite ne tranche pas", () => {
    const liste = "1. un\n2. deux\n\n";
    expect(actif(liste + "3")).toBe(actif(liste.trimEnd()));
    expect(actif(liste + "12")).toBe(actif(liste.trimEnd()));
    expect(actif(liste + "3.")).toBe(actif(liste.trimEnd()));
    expect(actif(liste + "3. Tr")).toContain("Tr");
    expect(actif(liste + "3 pommes")).toContain("3 pommes");
    expect(actif(liste + "3 ")).toContain("3");
  });

  it("jamais pour le premier texte du bloc, ni dans une fence, ni à la fin du texte", () => {
    expect(actif("42")).toContain("42");
    expect(actif("```\nx\n42")).toContain("42");
    const fin = m.finishStream("Un.\n\n3", null);
    expect(fin?.state.blocks.map((b) => b.html).join("")).toContain("<p>3</p>");
  });
});

describe("rendu incrémental", () => {
  it("découpe monotone : le décalage ne recule jamais, un bloc figé ne change plus, jamais de coupe dans une fence", () => {
    const texte = "Titre\n\n```py\na = 1\n\nb = 2\n```\n\nFin du texte";
    let etat: BlockStreamState | null = null;
    let pos = 0;
    const figes: string[] = [];
    for (let n = 1; n <= texte.length; n++) {
      etat = m.advanceStream(texte.slice(0, n), etat).state;
      expect(etat.pos).toBeGreaterThanOrEqual(pos);
      pos = etat.pos;
      const srcs = etat.blocks.map((b) => b.src);
      expect(srcs.slice(0, figes.length)).toEqual(figes);
      figes.splice(0, figes.length, ...srcs);
    }
    expect(figes).toEqual(["Titre\n\n", "```py\na = 1\n\nb = 2\n```\n"]);
    expect(texte.slice(pos)).toBe("Fin du texte");
  });

  it("blocs figés mis en cache une fois, le delta ne repasse que le bloc actif", () => {
    const prose = "Paragraphe **un**.\n\nParagraphe deux.\n\nTrois.\n\n";
    const live = liveRender(m);
    live(prose + "en cours");
    const taille = m.blockCacheSize;
    expect(taille).toBe(2);
    for (let i = 0; i < 20; i++) live(prose + "en cours" + "x".repeat(i));
    expect(m.blockCacheSize).toBe(taille);
    expect(m.renderMarkdown("Paragraphe **un**.")).toBe(m.renderMarkdown("Paragraphe **un**."));
  });

  it("le rendu live converge vers le rendu final pour de la prose", () => {
    const texte = "# Titre\n\nUn *paragraphe*.\n\n- a\n- b";
    expect(liveRender(m)(texte).replace(/\s+/g, "")).toBe(m.renderMarkdown(texte).replace(/\s+/g, ""));
  });

  it("cache LRU borné à 300 entrées", () => {
    for (let i = 0; i < 320; i++) m.renderMarkdown("ligne " + i);
    expect(m.cacheSize).toBe(300);
  });

  it("le rendu n'appelle jamais highlight.js : code échappé, flux comme rendu final", () => {
    let appels = 0;
    hljsGlobal.hljs = {
      getLanguage: () => true,
      highlight: () => {
        appels++;
        return { value: "<span>x</span>" };
      },
      highlightAuto: () => {
        appels++;
        return { value: "<span>x</span>" };
      },
    };
    const source = "Voici :\n```js\nconst a = 1 < 2;\n```\n\n```\nsans langue\n```\n";
    const final = m.renderMarkdown(source);
    const actif = m.renderStreamingActive("```js\nconst a = 1 < 2;");
    const live = liveRender(m)(source + "suite");
    expect(appels).toBe(0);
    for (const html of [final, actif, live]) {
      expect(html).not.toContain("<span>x</span>");
      expect(html).not.toContain("hljs-");
    }
    expect(final).toContain('<code class="hljs language-js">const a = 1 &lt; 2;</code>');
    expect(final).toContain('<code class="hljs">sans langue</code>');
  });

  it("chemin en code en ligne rendu cliquable", () => {
    expect(m.renderMarkdown("Voir `src/app.py:12`.")).toContain('class="elpis-path-link"');
  });

  it("chemin /work affiché sans le préfixe, celui écrit gardé pour le clic ; /work seul et hors /work inchangés", () => {
    const code = (md: string): [string, string | null, string | null] => {
      const tpl = document.createElement("template");
      tpl.innerHTML = m.renderMarkdown(md);
      const el = tpl.content.querySelector("code");
      return [el?.className ?? "", el?.getAttribute("data-chemin") ?? null, el?.textContent ?? null];
    };
    expect(code("`/work/a/b.md`")).toEqual(["elpis-path-link", "/work/a/b.md", "a/b.md"]);
    expect(code("`/work/a/b.md:12`")).toEqual(["elpis-path-link", "/work/a/b.md:12", "a/b.md:12"]);
    expect(code("`a/b.md`")).toEqual(["elpis-path-link", null, "a/b.md"]);
    expect(code("`/tmp/x.md`")).toEqual(["elpis-path-link", null, "/tmp/x.md"]);
    expect(code("`/work`")).toEqual(["", null, "/work"]);
    expect(code("`/work/`")).toEqual(["", null, "/work/"]);
    expect(code("`/etc/hosts`")).toEqual(["", null, "/etc/hosts"]);
    expect(m.renderMarkdown("`a/b.md`")).toContain(
      `<code class="elpis-path-link" title="Ouvrir dans l'éditeur">a/b.md</code>`,
    );
  });
});

describe("caret de flux", () => {
  it("injecté dans le dernier bloc de texte ou de code", () => {
    const caret = '<span class="elpis-stream-caret" aria-hidden="true"></span>';
    expect(injectCaret("<p>abc</p>\n")).toBe("<p>abc" + caret + "</p>");
    expect(injectCaret("<ul><li>a</li></ul>")).toBe("<ul><li>a" + caret + "</li></ul>");
    expect(injectCaret('<pre><code class="hljs">x</code></pre>')).toBe(
      '<pre><code class="hljs">x' + caret + "</code></pre>",
    );
    expect(injectCaret("brut")).toBe("brut" + caret);
    expect(injectCaret("")).toBe("");
  });
});

describe("HTML littéral (messages de l'utilisateur)", () => {
  function dom(html: string): DocumentFragment {
    const tpl = document.createElement("template");
    tpl.innerHTML = html;
    return tpl.content;
  }

  it("le HTML tapé est affiché tel quel, jamais interprété", () => {
    const hote = dom(m.renderMarkdown('Voici <b>gras</b> et <img src="x.png">', true));
    expect(hote.querySelector("b, img")).toBeNull();
    expect(hote.textContent).toContain('Voici <b>gras</b> et <img src="x.png">');
  });

  it("le Markdown reste rendu autour du HTML littéral", () => {
    const hote = dom(m.renderMarkdown("**fort** et <i>penché</i>\n\n- point <span>x</span>", true));
    expect(hote.querySelector("strong")?.textContent).toBe("fort");
    expect(hote.querySelector("li")?.textContent).toBe("point <span>x</span>");
    expect(hote.querySelector("i, span")).toBeNull();
  });

  it("HTML de bloc et HTML imbriqué (liste, citation) restent du texte", () => {
    const hote = dom(
      m.renderMarkdown('<div class="x">bloc</div>\n\n> cité <u>ici</u>\n\n<form><input name=a></form>', true),
    );
    expect(hote.querySelector("div, u, form, input")).toBeNull();
    expect(hote.querySelector("blockquote")?.textContent).toContain("cité <u>ici</u>");
    expect(hote.textContent).toContain('<div class="x">bloc</div>');
  });

  it.each(CHARGES)("charge rendue en texte et purifiée : %s", (charge) => {
    const html = m.renderMarkdown("Avant\n\n" + charge + "\n\nAprès", true);
    sansDanger(html);
    expect(dom(html).querySelector("img, svg, math, div, a[href^='javascript']")).toBeNull();
  });

  it("cache séparé : le même texte reste interprété pour une réponse", () => {
    const texte = "Un <b>mot</b>";
    expect(dom(m.renderMarkdown(texte, true)).querySelector("b")).toBeNull();
    expect(dom(m.renderMarkdown(texte)).querySelector("b")?.textContent).toBe("mot");
    expect(dom(m.renderMarkdown(texte, true)).querySelector("b")).toBeNull();
  });

  it("recherche : surlignage dans le texte littéral, sans interpréter le HTML", () => {
    const hote = dom(m.renderMarkdownHighlight("Le <b>mot</b> cherché", "mot", true));
    expect(hote.querySelector("b")).toBeNull();
    expect(hote.querySelector("mark")?.textContent).toBe("mot");
    expect(hote.textContent).toContain("<b>mot</b>");
  });
});
