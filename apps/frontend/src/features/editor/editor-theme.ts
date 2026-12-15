// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/editor-theme.ts — Monaco and terminal theme of the editor tied to the skin, taken from the computed tokens of its editor.css (ink or paper). */
import type { ITheme } from "@xterm/xterm";

type Rgba = readonly [number, number, number, number];

const HEX = /^#([0-9a-f]{3,8})$/i;
const RGB = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/i;

/** Computed CSS colour (#rgb, #rrggbb, #rrggbbaa, rgb(), rgba()); `null` if unreadable. */
export function readColor(raw: string): Rgba | null {
  const c = raw.trim();
  const h = HEX.exec(c);
  if (h) {
    let x = h[1] ?? "";
    if (x.length === 3 || x.length === 4) x = [...x].map((ch) => ch + ch).join("");
    if (x.length !== 6 && x.length !== 8) return null;
    const n = (i: number): number => parseInt(x.slice(i, i + 2), 16);
    return [n(0), n(2), n(4), x.length === 8 ? n(6) / 255 : 1];
  }
  const m = RGB.exec(c);
  if (!m) return null;
  const a = m[4] === undefined ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
  return [Number(m[1]), Number(m[2]), Number(m[3]), Math.max(0, Math.min(1, a))];
}

const two = (v: number): string =>
  Math.round(Math.max(0, Math.min(255, v)))
    .toString(16)
    .padStart(2, "0");

/** Monaco hex: #rrggbb, or #rrggbbaa when the colour is translucent. */
export function toHex(c: Rgba, alpha = c[3]): string {
  const base = "#" + two(c[0]) + two(c[1]) + two(c[2]);
  return alpha >= 1 ? base : base + two(alpha * 255);
}

/** `a` laid over `fond` at opacity `t` (opaque colour). */
export function mix(background: Rgba, a: Rgba, t: number): Rgba {
  return [
    background[0] + (a[0] - background[0]) * t,
    background[1] + (a[1] - background[1]) * t,
    background[2] + (a[2] - background[2]) * t,
    1,
  ];
}

/** Luminance relative WCAG. */
export function luminance(c: Rgba): number {
  const lin = (v: number): number => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
}

export function contrast(a: Rgba, b: Rgba): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

/** Monaco colouring rule (`foreground` without #). */
interface SyntaxRule {
  token: string;
  foreground: string;
  fontStyle?: string;
}

/** ANSI palette set by the skin: absent colours = the terminal's default palette. */
type AnsiPalette = Partial<Record<"red" | "green" | "yellow" | "blue" | "magenta" | "cyan", Rgba>>;

/** Tokens read for the theme: code surface, ink, subtle, accent, success, danger, syntax, braces, ANSI. */
interface CodeTokens {
  background: Rgba;
  text: Rgba;
  subtle: Rgba;
  accent: Rgba;
  ok: Rgba;
  danger: Rgba;
  syntax: SyntaxRule[];
  brace: Rgba | null;
  ansi: AnsiPalette;
}

const SYNTAX_RULES: readonly (readonly [token: string, cssVar: string, style?: string])[] = [
  ["keyword", "--ed-syn-mot"],
  ["storage", "--ed-syn-mot"],
  ["tag", "--ed-syn-mot"],
  ["string", "--ed-syn-texte"],
  ["attribute.value", "--ed-syn-texte"],
  ["number", "--ed-syn-nombre"],
  ["regexp", "--ed-syn-nombre"],
  ["constant", "--ed-syn-nombre"],
  ["comment", "--ed-syn-com", "italic"],
  ["type", "--ed-syn-type"],
  ["attribute.name", "--ed-syn-type"],
  ["identifier", "--ed-syn-var"],
  ["variable", "--ed-syn-var"],
  ["delimiter", "--ed-syn-op"],
  ["operator", "--ed-syn-op"],
];

const ANSI: readonly (readonly [color: keyof AnsiPalette, cssVar: string, fallback?: string])[] = [
  ["red", "--ed-ansi-rouge", "--ed-danger"],
  ["green", "--ed-ansi-vert", "--ed-ok"],
  ["yellow", "--ed-ansi-jaune", "--ed-warn"],
  ["blue", "--ed-ansi-bleu"],
  ["magenta", "--ed-ansi-magenta"],
  ["cyan", "--ed-ansi-cyan"],
];

const BLACK: Rgba = [0, 0, 0, 1];
const WHITE: Rgba = [255, 255, 255, 1];

/** Tokens read on the editor's root element; an unreadable token takes a safe value. */
export function readTokens(read: (name: string) => string, dark: boolean): CodeTokens {
  const pick = (name: string, fallback: Rgba): Rgba => {
    const c = readColor(read(name));
    return c && c[3] > 0 ? c : fallback;
  };
  const background = pick("--ed-code-bg", dark ? [13, 17, 23, 1] : WHITE);
  const opaqueBackground: Rgba =
    background[3] < 1 ? mix(dark ? BLACK : WHITE, background, background[3]) : background;
  const optional = (name: string): Rgba | null => {
    const c = readColor(read(name));
    return c && c[3] > 0 ? c : null;
  };
  const syntax: SyntaxRule[] = [];
  for (const [token, cssVar, fontStyle] of SYNTAX_RULES) {
    const c = optional(cssVar);
    if (c) syntax.push({ token, foreground: toHex(c, 1).slice(1), ...(fontStyle ? { fontStyle } : {}) });
  }
  const ansi: AnsiPalette = {};
  for (const [color, cssVar, fallback] of ANSI) {
    const c = optional(cssVar) ?? (fallback ? optional(fallback) : null);
    if (c) ansi[color] = c;
  }
  return {
    background: opaqueBackground,
    text: pick("--ed-code-fg", dark ? [201, 209, 217, 1] : [30, 41, 59, 1]),
    subtle: pick("--ed-code-muted", dark ? [139, 148, 158, 1] : [100, 116, 139, 1]),
    accent: pick("--ed-code-accent", [37, 99, 235, 1]),
    ok: pick("--ok-text", [22, 163, 74, 1]),
    danger: pick("--danger-text", [220, 38, 38, 1]),
    syntax,
    brace: optional("--ed-syn-op"),
    ansi,
  };
}

/** Colours of the Monaco editor (theme inherited from vs / vs-dark: the syntax colouring stays its own). */
export function monacoColors(j: CodeTokens, dark: boolean): Record<string, string> {
  const f = j.background;
  const t = j.text;
  const raised = mix(f, t, dark ? 0.06 : 0.035);
  const line = (a: number): string => toHex(t, a);
  const braces: Record<string, string> = {};
  if (j.brace)
    for (const i of [1, 2, 3, 4, 5, 6]) braces[`editorBracketHighlight.foreground${i}`] = toHex(j.brace, 1);
  return {
    ...braces,
    "editorUnnecessaryCode.opacity": "#000000b8",
    "editor.background": toHex(f),
    "editor.foreground": toHex(t),
    "editorGutter.background": toHex(f),
    "editorLineNumber.foreground": toHex(j.subtle, 0.75),
    "editorLineNumber.activeForeground": toHex(t),
    "editor.lineHighlightBackground": line(dark ? 0.045 : 0.035),
    "editor.lineHighlightBorder": "#00000000",
    "editor.selectionBackground": toHex(j.accent, dark ? 0.34 : 0.22),
    "editor.inactiveSelectionBackground": toHex(j.accent, dark ? 0.18 : 0.12),
    "editor.selectionHighlightBackground": toHex(j.accent, 0.14),
    "editor.wordHighlightBackground": toHex(j.accent, 0.12),
    "editor.findMatchHighlightBackground": toHex(j.accent, 0.22),
    "editorCursor.foreground": toHex(dark ? mix(j.accent, WHITE, 0.25) : j.accent),
    "editorIndentGuide.background1": line(0.08),
    "editorIndentGuide.activeBackground1": line(0.22),
    "editorWhitespace.foreground": line(0.16),
    "editorRuler.foreground": line(0.08),
    "editorBracketMatch.background": toHex(j.accent, 0.16),
    "editorBracketMatch.border": toHex(j.accent, 0.5),
    "editorWidget.background": toHex(raised),
    "editorWidget.border": line(0.12),
    "editorSuggestWidget.background": toHex(raised),
    "editorSuggestWidget.border": line(0.12),
    "editorSuggestWidget.selectedBackground": toHex(j.accent, dark ? 0.3 : 0.16),
    "editorHoverWidget.background": toHex(raised),
    "editorHoverWidget.border": line(0.12),
    "editorStickyScroll.background": toHex(f),
    "editorStickyScrollHover.background": toHex(raised),
    "input.background": toHex(f),
    "input.border": line(0.16),
    focusBorder: toHex(j.accent, 0.7),
    "scrollbar.shadow": "#00000000",
    "scrollbarSlider.background": line(0.1),
    "scrollbarSlider.hoverBackground": line(0.18),
    "scrollbarSlider.activeBackground": line(0.26),
    "minimap.background": toHex(f),
    "diffEditor.insertedTextBackground": toHex(j.ok, dark ? 0.22 : 0.16),
    "diffEditor.removedTextBackground": toHex(j.danger, dark ? 0.22 : 0.14),
    "diffEditor.insertedLineBackground": toHex(j.ok, dark ? 0.1 : 0.08),
    "diffEditor.removedLineBackground": toHex(j.danger, dark ? 0.1 : 0.07),
    "diffEditorGutter.insertedLineBackground": toHex(j.ok, 0.16),
    "diffEditorGutter.removedLineBackground": toHex(j.danger, 0.16),
    "diffEditor.diagonalFill": line(0.08),
  };
}

/** Terminal colours (xterm): same surface as the code, ANSI palette readable on ink as on paper, overridden by the skin. */
export function themeTerminal(j: CodeTokens, dark: boolean): ITheme {
  const f = toHex(j.background);
  const fromSkin: ITheme = {};
  for (const [color, c] of Object.entries(j.ansi)) fromSkin[color as keyof AnsiPalette] = toHex(c, 1);
  const common = {
    background: f,
    foreground: toHex(j.text),
    cursor: toHex(dark ? mix(j.accent, WHITE, 0.25) : j.accent),
    cursorAccent: f,
    selectionBackground: toHex(j.accent, dark ? 0.38 : 0.24),
  };
  if (dark)
    return {
      ...common,
      black: f,
      red: "#f47067",
      green: "#7fbf7f",
      yellow: "#d9b66f",
      blue: "#6cb6ff",
      magenta: "#d2a8ff",
      cyan: "#56c7c0",
      white: toHex(j.text),
      brightBlack: toHex(j.subtle),
      brightRed: "#ff8f87",
      brightGreen: "#9bd89b",
      brightYellow: "#ecc98a",
      brightBlue: "#94cbff",
      brightMagenta: "#e2c5ff",
      brightCyan: "#7fdcd5",
      brightWhite: "#f4f1ea",
      ...fromSkin,
    };
  return {
    ...common,
    black: "#24292f",
    red: "#b42318",
    green: "#1f7a3a",
    yellow: "#8a5a00",
    blue: "#1f5fbf",
    magenta: "#8239b8",
    cyan: "#0f6f73",
    white: "#5b6470",
    brightBlack: toHex(j.subtle),
    brightRed: "#c93a2c",
    brightGreen: "#26874a",
    brightYellow: "#9a6700",
    brightBlue: "#2f6fd1",
    brightMagenta: "#9446c9",
    brightCyan: "#12807f",
    brightWhite: "#1f2328",
    ...fromSkin,
  };
}

export const INK_THEME = "elpis-encre";
export const PAPER_THEME = "elpis-papier";

interface MonacoThemes {
  editor: {
    defineTheme(
      name: string,
      t: {
        base: "vs" | "vs-dark";
        inherit: boolean;
        rules: SyntaxRule[];
        colors: Record<string, string>;
      },
    ): void;
    setTheme(name: string): void;
  };
}

/** Tokens read on `root`; dark according to the real surface (paper on a dark-mode page, dark-based theme). */
export function tokensOf(root: Element, darkRequested: boolean): { j: CodeTokens; dark: boolean } {
  const style = getComputedStyle(root);
  const j = readTokens((n) => style.getPropertyValue(n), darkRequested);
  return { j, dark: luminance(j.background) < 0.18 };
}

// Last definition passed to each Monaco, by name: redefining an identical theme regenerates its colour sheet and makes the whole page recompute styles.
const defined = new WeakMap<object, Map<string, string>>();

/** Defines (if its tokens changed) and sets the editor theme tied to the skin from the tokens of `root`; returns the terminal theme. */
export function applyElpisTheme(monaco: MonacoThemes, root: Element, darkRequested: boolean): ITheme {
  const { j, dark } = tokensOf(root, darkRequested);
  const name = dark ? INK_THEME : PAPER_THEME;
  const theme = {
    base: dark ? ("vs-dark" as const) : ("vs" as const),
    inherit: true,
    rules: j.syntax,
    colors: monacoColors(j, dark),
  };
  const key = JSON.stringify(theme);
  let names = defined.get(monaco.editor);
  if (!names) defined.set(monaco.editor, (names = new Map()));
  if (names.get(name) !== key) {
    monaco.editor.defineTheme(name, theme);
    names.set(name, key);
  }
  monaco.editor.setTheme(name);
  return themeTerminal(j, dark);
}
