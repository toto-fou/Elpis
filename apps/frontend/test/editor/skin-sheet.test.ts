// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/skin-sheet.test.ts — feuille d'éditeur du skin : liée une fois, remplacée après chargement, retirée à la demande, dernière demande gagnante. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { loadEditorSheet } from "../../src/features/editor/skin-sheet";

const links = (): HTMLElement[] => Array.from(document.head.querySelectorAll<HTMLElement>("[href]"));
const report = (l: HTMLElement | undefined, type = "load"): void => {
  const handler = (l as unknown as Record<string, unknown> | undefined)?.[`on${type}`];
  if (typeof handler === "function") (handler as () => void)();
};

// Élément inerte à la place d'un vrai <link> : le chargement ne se résout qu'au signal du test.
beforeEach(() => {
  const create = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation(() => create("div"));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await loadEditorSheet("");
  document.head.innerHTML = "";
});

describe("feuille d'éditeur", () => {
  it("se résout une fois la feuille chargée, et pose son identifiant", async () => {
    let finished = false;
    const p = loadEditorSheet("/a.css").then(() => {
      finished = true;
    });
    await Promise.resolve();
    expect(finished).toBe(false);
    report(links()[0]);
    await p;
    expect(finished).toBe(true);
    expect(document.getElementById("elpis-skin-editeur")?.getAttribute("href")).toBe("/a.css");
  });

  it("la même feuille n'est pas rechargée", async () => {
    const p = loadEditorSheet("/a.css");
    report(links()[0]);
    await p;
    await loadEditorSheet("/a.css");
    expect(links()).toHaveLength(1);
  });

  it("l'ancienne reste jusqu'au chargement de la nouvelle", async () => {
    const a = loadEditorSheet("/a.css");
    report(links()[0]);
    await a;
    const b = loadEditorSheet("/b.css");
    expect(links()).toHaveLength(2);
    report(links()[1]);
    await b;
    expect(links().map((l) => l.getAttribute("href"))).toEqual(["/b.css"]);
  });

  it("deux demandes rapprochées : seule la dernière reste", async () => {
    const a = loadEditorSheet("/a.css");
    const b = loadEditorSheet("/b.css");
    const [la, lb] = links();
    report(lb);
    report(la);
    await Promise.all([a, b]);
    expect(links().map((l) => l.getAttribute("href"))).toEqual(["/b.css"]);
    expect(lb?.id).toBe("elpis-skin-editeur");
  });

  it("feuille en échec : la promesse se résout quand même ; vide : retirée", async () => {
    const a = loadEditorSheet("/absente.css");
    report(links()[0], "error");
    await a;
    await loadEditorSheet("");
    expect(document.getElementById("elpis-skin-editeur")).toBeNull();
  });
});
