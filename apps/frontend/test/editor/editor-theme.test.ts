// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/editor-theme.test.ts — thème de l'éditeur lié au skin : lecture des couleurs calculées, hex Monaco, mélange, contraste, couleurs de l'éditeur et du terminal, thème posé par nom. */
import { describe, expect, it, vi } from "vitest";

import {
  applyElpisTheme,
  luminance,
  monacoColors,
  readColor,
  readTokens,
  mix,
  themeTerminal,
  INK_THEME,
  PAPER_THEME,
  toHex,
} from "../../src/features/editor/editor-theme";

const HEX_MONACO = /^#[0-9a-f]{6}([0-9a-f]{2})?$/;

type Rgba = Parameters<typeof luminance>[0];

function contrast(a: Rgba, b: Rgba): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

describe("couleurs calculées", () => {
  it("lit #rgb, #rrggbb, #rrggbbaa, rgb(), rgba() et la syntax à barre", () => {
    expect(readColor("#fff")).toEqual([255, 255, 255, 1]);
    expect(readColor(" #1f1b17 ")).toEqual([31, 27, 23, 1]);
    expect(readColor("#00000080")?.[3]).toBeCloseTo(0.502, 2);
    expect(readColor("rgb(184, 138, 61)")).toEqual([184, 138, 61, 1]);
    expect(readColor("rgba(184, 138, 61, 0.22)")).toEqual([184, 138, 61, 0.22]);
    expect(readColor("rgb(15 23 42 / 18%)")).toEqual([15, 23, 42, 0.18]);
    expect(readColor("var(--x)")).toBeNull();
    expect(readColor("")).toBeNull();
  });

  it("écrit l'alpha seulement quand la couleur est translucide", () => {
    expect(toHex([255, 0, 0, 1])).toBe("#ff0000");
    expect(toHex([255, 0, 0, 1], 0.5)).toBe("#ff000080");
    expect(toHex([300, -4, 10.4, 1])).toBe("#ff000a");
  });

  it("mélange et contraste WCAG", () => {
    expect(mix([0, 0, 0, 1], [255, 255, 255, 1], 0.5)).toEqual([127.5, 127.5, 127.5, 1]);
    expect(contrast([0, 0, 0, 1], [255, 255, 255, 1])).toBeCloseTo(21, 0);
    expect(contrast([255, 255, 255, 1], [255, 255, 255, 1])).toBeCloseTo(1, 5);
  });

  it("jeton illisible ou transparent : valeur sûre ; fond translucide posé sur noir ou blanc", () => {
    const empty = readTokens(() => "", true);
    expect(empty.background).toEqual([13, 17, 23, 1]);
    const translucent = readTokens((n) => (n === "--ed-code-bg" ? "rgba(255, 255, 255, 0.5)" : ""), false);
    expect(translucent.background).toEqual([255, 255, 255, 1]);
  });
});

describe("jetons du skin", () => {
  const read =
    (table: Record<string, string>) =>
    (n: string): string =>
      table[n] ?? "";

  it("syntax : une règle par jeton posé, commentaires en italique ; rien sans jeton", () => {
    expect(readTokens(() => "", true).syntax).toEqual([]);
    const { syntax } = readTokens(
      read({ "--ed-syn-mot": "#d8ad62", "--ed-syn-com": "rgb(139, 130, 117)" }),
      true,
    );
    expect(syntax).toContainEqual({ token: "keyword", foreground: "d8ad62" });
    expect(syntax).toContainEqual({ token: "comment", foreground: "8b8275", fontStyle: "italic" });
    expect(syntax.some((r) => r.token === "string")).toBe(false);
  });

  it("accolades : couleur du jeton des opérateurs, sinon celles de Monaco", () => {
    const without = monacoColors(
      readTokens(() => "", true),
      true,
    );
    expect(without["editorBracketHighlight.foreground1"]).toBeUndefined();
    const withOp = monacoColors(readTokens(read({ "--ed-syn-op": "#b5ad9f" }), true), true);
    expect(withOp["editorBracketHighlight.foreground1"]).toBe("#b5ad9f");
    expect(withOp["editorBracketHighlight.foreground6"]).toBe("#b5ad9f");
  });

  it("terminal : --ed-ansi-* puis statuts du skin, sinon la palette par défaut", () => {
    const fallback = themeTerminal(
      readTokens(() => "", true),
      true,
    );
    expect(fallback.red).toBe("#f47067");
    const statuses = themeTerminal(
      readTokens(read({ "--ed-danger": "#e8917f", "--ed-ok": "#9cc08a" }), true),
      true,
    );
    expect(statuses.red).toBe("#e8917f");
    expect(statuses.green).toBe("#9cc08a");
    expect(statuses.blue).toBe(fallback.blue);
    const ansi = themeTerminal(
      readTokens(
        read({ "--ed-danger": "#e8917f", "--ed-ansi-rouge": "#ff0000", "--ed-ansi-bleu": "#0000ff" }),
        false,
      ),
      false,
    );
    expect(ansi.red).toBe("#ff0000");
    expect(ansi.blue).toBe("#0000ff");
  });
});

describe("thèmes", () => {
  const tokens = readTokens(
    (n) =>
      ({
        "--ed-code-bg": "#1f1b17",
        "--ed-code-fg": "#e8e1d5",
        "--ed-code-muted": "#a69a88",
        "--ed-code-accent": "#b88a3d",
        "--ok-text": "#15803d",
        "--danger-text": "#b91c1c",
      })[n] ?? "",
    true,
  );

  it("Monaco : toutes les couleurs en hex valide, fond et marge sur la surface de code", () => {
    const c = monacoColors(tokens, true);
    expect(c["editor.background"]).toBe("#1f1b17");
    expect(c["editorGutter.background"]).toBe("#1f1b17");
    expect(c["editor.foreground"]).toBe("#e8e1d5");
    for (const [key, v] of Object.entries(c)) expect(v, key).toMatch(HEX_MONACO);
  });

  it("le texte du code reste lisible sur sa surface (AA)", () => {
    expect(contrast(tokens.text, tokens.background)).toBeGreaterThanOrEqual(4.5);
  });

  it("terminal : surface du code et les seize couleurs ANSI, en encre comme en papier", () => {
    for (const sombre of [true, false]) {
      const t = themeTerminal(tokens, sombre);
      expect(t.background).toBe("#1f1b17");
      for (const k of ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"]) {
        expect(t[k as keyof typeof t], k).toMatch(HEX_MONACO);
        const bright = "bright" + k.charAt(0).toUpperCase() + k.slice(1);
        expect(t[bright as keyof typeof t], bright).toMatch(HEX_MONACO);
      }
    }
  });

  it("encre ou papier selon la surface réelle, pas seulement selon le réglage", () => {
    const monaco = { editor: { defineTheme: vi.fn(), setTheme: vi.fn() } };
    const root = document.createElement("div");
    document.body.appendChild(root);
    root.style.setProperty("--ed-code-bg", "#ffffff");
    applyElpisTheme(monaco, root, false);
    expect(monaco.editor.defineTheme).toHaveBeenCalledWith(
      PAPER_THEME,
      expect.objectContaining({ base: "vs", inherit: true }),
    );
    expect(monaco.editor.setTheme).toHaveBeenLastCalledWith(PAPER_THEME);
    root.style.setProperty("--ed-code-bg", "#1f1b17");
    applyElpisTheme(monaco, root, true);
    expect(monaco.editor.defineTheme).toHaveBeenLastCalledWith(
      INK_THEME,
      expect.objectContaining({ base: "vs-dark" }),
    );
    expect(monaco.editor.setTheme).toHaveBeenLastCalledWith(INK_THEME);
    // Papier sur une page en mode sombre : la surface est sombre, le thème suit.
    applyElpisTheme(monaco, root, false);
    expect(monaco.editor.setTheme).toHaveBeenLastCalledWith(INK_THEME);
    root.remove();
  });

  it("jetons inchangés : le thème n'est pas redéfini (Monaco garde sa feuille), seulement reposé ; un jeton changé le redéfinit", () => {
    const monaco = { editor: { defineTheme: vi.fn(), setTheme: vi.fn() } };
    const root = document.createElement("div");
    document.body.appendChild(root);
    root.style.setProperty("--ed-code-bg", "#1f1b17");
    applyElpisTheme(monaco, root, true);
    applyElpisTheme(monaco, root, true);
    expect(monaco.editor.defineTheme).toHaveBeenCalledTimes(1);
    expect(monaco.editor.setTheme).toHaveBeenCalledTimes(2);
    expect(monaco.editor.setTheme).toHaveBeenLastCalledWith(INK_THEME);
    root.style.setProperty("--ed-code-bg", "#101418");
    applyElpisTheme(monaco, root, true);
    expect(monaco.editor.defineTheme).toHaveBeenCalledTimes(2);
    root.remove();
  });
});
