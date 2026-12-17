// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/render/stream-blocks-cases.test.ts — edge cases of the stream split: link definitions, finished then extended text, stable frozen blocks, large regions, large active block. */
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

function streamIn(
  text: string,
  step: number,
  state: BlockStreamState | null = null,
): BlockStreamState | null {
  let e = state;
  for (let n = Math.min(step, text.length); ; n = Math.min(n + step, text.length)) {
    e = m.advanceStream(text.slice(0, n), e).state;
    if (n >= text.length) return e;
  }
}

/** HTML of the blocks once `final` is received, after `streamed` was streamed. */
function finish(streamed: string, final: string, step = 3): string {
  const r = m.finishStream(final, streamIn(streamed, step));
  return r ? norm(html(r.state)) : "";
}

describe("reference link definitions", () => {
  it("a definition at the head of the message still applies after a resume", () => {
    const streamed = "[d]: https://exemple.test/d\n\nVoir [d].\n\nDeux.\n\nTrois fin";
    const final = "[d]: https://exemple.test/d\n\nVoir [d].\n\nDeux.\n\nTrois FIN\n";
    expect(finish(streamed, final)).toBe(norm(m.renderMarkdown(final)));
    expect(finish(streamed, final)).toContain('<a href="https://exemple.test/d">d</a>');
  });

  it("a definition right after a fence still applies after a resume", () => {
    const streamed = "```\nx\n```\n\n[d]: https://exemple.test/d\n\nVoir [d].\n\nDeux.\n\nTrois fin";
    const final = streamed.slice(0, -3) + "FIN\n";
    expect(finish(streamed, final)).toBe(norm(m.renderMarkdown(final)));
  });

  it("a definition title on the next line is neither lost nor rendered as a paragraph", () => {
    const text = '[d]: https://exemple.test/d\n"Le titre"\n\nVoir [d].\n';
    expect(finish(text, text, 1)).toBe(norm(m.renderMarkdown(text)));
    expect(finish(text, text, 1)).toContain('title="Le titre"');
  });

  it("a definition re-renders only the blocks that cite its label, once", () => {
    let text = "";
    for (let k = 0; k < 30; k++) text += `Phrase ${k} appuyée par [s${k % 3}].\n\n`;
    const body = text;
    text +=
      "[s0]: https://exemple.test/0\n[s1]: https://exemple.test/1\n[s2]: https://exemple.test/2\n\nFin.\n";
    let state = streamIn(body, 7);
    const render = vi.spyOn(marked.Parser, "parse");
    let calls = 0;
    try {
      for (let n = body.length + 7; n < text.length + 7; n += 7) {
        state = m.advanceStream(text.slice(0, Math.min(n, text.length)), state).state;
        calls++;
      }
      // One render of the active block per call, the last frozen paragraph, then each cited block once.
      expect(render.mock.calls.length - calls).toBeLessThanOrEqual(30 + 2);
    } finally {
      render.mockRestore();
    }
    const done = m.finishStream(text, state);
    expect(norm(done ? html(done.state) : "")).toBe(norm(m.renderMarkdown(text)));
  });

  it("a block that cites no new label keeps its object", () => {
    const text = "Sans renvoi.\n\nAvec [x] et [y].\n\n[x]: https://exemple.test/x\n\nFin.\n";
    const before = streamIn(text.slice(0, text.indexOf("[x]:")), 4);
    const after = m.advanceStream(text, before).state;
    expect(after.blocks[0]).toBe(before?.blocks[0]);
    expect(after.blocks[1]?.html).toContain('<a href="https://exemple.test/x">x</a>');
  });
});

describe("finished then extended text (Continue after Stop or truncation)", () => {
  // The stopped message keeps the state of `finishStream`; the continuation extends its text chunk by chunk.
  function resume(cut: string, full: string): string {
    let state = m.finishStream(cut, streamIn(cut, 3))?.state ?? null;
    for (let n = cut.length + 3; n < full.length; n += 3)
      state = m.advanceStream(full.slice(0, n), state).state;
    const r = m.finishStream(full, state);
    return r ? norm(html(r.state)) : "";
  }

  it("a sentence cut in the middle of a word stays one paragraph", () => {
    const full = "Intro.\n\nVoici le début de la réponse complète.\n\nFin.\n";
    expect(resume("Intro.\n\nVoici le début de la répo", full)).toBe(norm(m.renderMarkdown(full)));
  });

  it("a cut fence goes on, the text after it is not code", () => {
    const full = "Texte\n\n```py\nx = 1\ny = 2\n```\n\nAprès le code, du **texte**.\n\nFin.\n";
    expect(resume("Texte\n\n```py\nx = 1\n", full)).toBe(norm(m.renderMarkdown(full)));
  });

  it("finishing the same text twice gives the same HTML", () => {
    const text = "Un.\n\n- a\n- b\n\nFin";
    const a = m.finishStream(text, streamIn(text, 2));
    const b = m.finishStream(text, a?.state ?? null);
    expect(html(b?.state ?? a!.state)).toBe(html(a!.state));
  });
});

describe("stable frozen blocks", () => {
  it("a table interrupting a paragraph decides the paragraph up to its second line", () => {
    const streamed = "Para\n| a | b |\n|---|---|\n| 1 | 2 |\n\nFin du texte";
    const final = "Para\n| a | b |\nplus une ligne\n| 1 | 2 |\n\nFin du texte\n";
    expect(finish(streamed, final)).toBe(norm(m.renderMarkdown(final)));
  });

  it.each([
    ["rule", "Un\n***\n===\n"],
    ["indented bullet", "Para\n  - puce\nsuite\n---\n"],
    ["tag", "Texte\n<summary>R</summary>\n=====\n"],
  ])("an underline arriving later makes a heading as in the full render (%s)", (_n, text) => {
    expect(finish(text, text, 1)).toBe(norm(m.renderMarkdown(text)));
  });

  it("a paragraph followed by a fence or a list is frozen at once", () => {
    expect(m.advanceStream("Voici le code :\n```py\nx", null).state.blocks.length).toBe(1);
    expect(m.advanceStream("Intro :\n- a\n- b", null).state.blocks.length).toBe(1);
  });

  it("a quote whose raw text marked rewrites does not stop the split", () => {
    const text = "> - puce citée\n10) dix\n\nUn.\n\nDeux.\n\nTrois";
    expect(m.advanceStream(text, null).state.blocks.length).toBe(2);
    expect(finish(text, text)).toBe(norm(m.renderMarkdown(text)));
  });

  it.each([
    ["fence opened on the last line", "Voici le code :\n```\n"],
    ["empty bullet on the last line", "Liste :\n\n- "],
  ])("the final line break counts as in the full render (%s)", (_n, text) => {
    expect(finish(text, text, 1)).toBe(norm(m.renderMarkdown(text)));
  });
});

describe("intended differences from the full render", () => {
  it("an attribute value never closed does not swallow the rest of the message in blocks", () => {
    const text = '<div class=">\n\nParagraphe **dans** un div.\n\nHors du div.\n';
    expect(norm(m.renderMarkdown(text))).toBe("");
    expect(finish(text, text)).toContain("Hors du div.");
  });
});

describe("large regions", () => {
  it("after a burst ending with a long list, what follows freezes from 20 % growth of the region", () => {
    let a = "";
    for (let k = 1; a.length < 60000; k++) a += `Paragraphe ${k} avec un peu de text pour remplir.\n\n`;
    for (let k = 1; a.length < 100000; k++) a += `- élément ${k} de la longue liste finale\n`;
    let r = m.advanceStream(a, null);
    const frozen = r.state.blocks.length;
    let t = a + "\nUn paragraphe après la liste.\n\n";
    for (let k = 0; k < 400; k++) {
      t += "Encore un paragraphe ordinaire.\n\n";
      r = m.advanceStream(t, r.state);
    }
    expect(r.state.blocks.length).toBeGreaterThan(frozen + 100);
  });

  it("the close of an open fence is searched from the last line read", () => {
    let t = "```py\n";
    let state: BlockStreamState | null = null;
    for (let k = 0; k < 50; k++) {
      t += `x_${k} = ${k}\n`;
      state = m.advanceStream(t, state).state;
      expect(state.fenceSeen).toBe(t.length);
    }
    expect(readFence(t + "```\n", 0, state?.fenceSeen)).toEqual(readFence(t + "```\n", 0));
    expect(m.advanceStream(t + "```\n\nSuite", state).state.blocks.length).toBe(1);
  });
});

describe("large active block", () => {
  it("a loose list longer than the prose limit keeps its items and its code blocks", () => {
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

  it("after a burst ending with a long list, the active block is never shown raw", () => {
    let a = "";
    for (let k = 1; a.length < 60000; k++) a += `Paragraphe ${k} avec un peu de text pour remplir.\n\n`;
    for (let k = 1; a.length < 100000; k++) a += `- élément ${k} de la longue liste finale\n`;
    let r = m.advanceStream(a, null);
    let t = a + "\nUn paragraphe après la liste.\n\n";
    for (let k = 0; k < 100; k++) {
      t += "Encore un paragraphe ordinaire.\n\n";
      r = m.advanceStream(t, r.state);
      expect(r.activeHtml.startsWith('<div style="white-space:pre-wrap">'), `step ${k}`).toBe(false);
    }
  });

  it("the finished chunks of a large active block are rendered only once", () => {
    let t = "";
    for (let k = 1; t.length < 14000; k++) t += `- élément ${k}\n\n  détail de l'élément ${k}\n\n`;
    m.advanceStream(t, null);
    const render = vi.spyOn(marked.Parser, "parse");
    try {
      m.advanceStream(t + "suite", null);
      expect(render.mock.calls.length).toBeLessThanOrEqual(3);
    } finally {
      render.mockRestore();
    }
  });
});
