// SPDX-License-Identifier: MIT
/** packages/office/src/design/theme.ts — the one design of the Word, PowerPoint and Excel files: every colour is derived from an accent, so a brand colour alone gives a complete look. */
import type { Aliases, Notes } from "../input/fields";
import { fold, isFields, nearest, plainText, rename } from "../input/fields";
import { colorBlindDifference, contrast, difference, fromLch, readColor, shade, toLch } from "./color";
import type { Hex } from "./color";

export interface Theme {
  readonly name: string;
  /** Light text on a dark background (slides only). */
  readonly dark: boolean;
  readonly accent: Hex;
  /** Accent as text on the background: headings, large figures. */
  readonly accentInk: Hex;
  /** Pale and very pale washes of the accent. */
  readonly accentSoft: Hex;
  readonly accentFaint: Hex;
  /** The accent as a full background: white text reads on it. */
  readonly accentDeep: Hex;
  readonly background: Hex;
  readonly surface: Hex;
  readonly ink: Hex;
  readonly inkSoft: Hex;
  readonly muted: Hex;
  readonly rule: Hex;
  /** Marks kept in the background: bars that are not highlighted, the base line of an axis. */
  readonly quiet: Hex;
  readonly positive: Hex;
  readonly negative: Hex;
  readonly warning: Hex;
  /** Colours of the data series, in order; the first is the accent, the first six are the accents of the theme part. */
  readonly series: readonly Hex[];
  /** The first data colour faded, the palest first: earlier years beside the current one. */
  readonly past: readonly [Hex, Hex, Hex];
  /** The colours of the theme part of the file. */
  readonly slots: Slots;
  readonly headingFont: string;
  readonly bodyFont: string;
  readonly monoFont: string;
}

/** Accent and background of the named looks. */
const LOOKS: Readonly<Record<string, { accent: Hex; background?: Hex; aliases: readonly string[] }>> = {
  corporate: {
    accent: "1F5FAE",
    aliases: ["blue", "bleu", "default", "standard", "business", "professional", "pro", "modern"],
  },
  slate: { accent: "3F5F8C", aliases: ["gris", "grey", "gray", "neutral", "neutre", "minimal", "sobre"] },
  emerald: { accent: "0B7A55", aliases: ["green", "vert", "emeraude", "nature"] },
  plum: { accent: "7A3E8E", aliases: ["purple", "violet", "prune"] },
  sand: { accent: "A85A1F", aliases: ["orange", "sable", "warm", "chaud", "brown", "terracotta"] },
  midnight: { accent: "5B9DF5", background: "0E1724", aliases: ["dark", "sombre", "nuit", "night"] },
  carbon: { accent: "F08A3C", background: "17191C", aliases: ["noir", "black", "charbon"] },
};

/** Hues that may follow the accent in charts, by preference. */
const COMPANIONS: readonly Hex[] = [
  "DB7320",
  "0E9B8A",
  "D09A08",
  "8A4FBF",
  "C8433F",
  "2F6FBF",
  "D67BA8",
  "5E8C31",
];

const FONT = "Calibri";
const MONO = "Consolas";

/** The accent as a chart mark: neither too dark, too pale nor too grey to be told from the others. */
function mark(accent: Hex, dark: boolean): Hex {
  const [lightness, chroma, hue] = toLch(accent);
  const held = Math.min(dark ? 0.7 : 0.72, Math.max(dark ? 0.55 : 0.45, lightness));
  const vivid = chroma > 0.04 ? Math.max(0.105, chroma) : chroma;
  return held === lightness && vivid === chroma ? accent : fromLch([held, vivid, hue]);
}

const apart = (a: Hex, b: Hex): boolean => colorBlindDifference(a, b) >= 8.5 && difference(a, b) >= 15.5;

/** The colours of `left` after `chain`, each apart from its neighbour, preferred ones first; null when no order works. */
function arrange(chain: readonly Hex[], left: readonly Hex[]): Hex[] | null {
  if (left.length === 0) return [...chain];
  for (const next of left) {
    if (!apart(chain.at(-1) ?? next, next)) continue;
    const found = arrange(
      [...chain, next],
      left.filter((hex) => hex !== next),
    );
    if (found) return found;
  }
  return null;
}

/** Data colours: the accent, then the companion hues that cannot be mistaken for it, in an order that keeps neighbours apart for colour-blind readers too. */
function seriesFor(accent: Hex, dark: boolean): Hex[] {
  const first = mark(accent, dark);
  const others = COMPANIONS.map((hex): Hex => {
    const [lightness, chroma, hue] = toLch(hex);
    return dark ? fromLch([Math.min(0.695, Math.max(lightness + 0.06, 0.6)), chroma, hue]) : hex;
  }).filter((hex) => difference(hex, first) >= 15);
  for (let kept = others.length; kept > 0; kept--) {
    const found = arrange([first], others.slice(0, kept));
    if (found) return [...found, ...others.slice(kept)].slice(0, 8);
  }
  return [first, ...others].slice(0, 8);
}

/** The colour itself when it reads on the background, else a darker (or lighter) step of it that does. */
function legible(color: Hex, background: Hex, ratio: number, step: number): Hex {
  const [lightness, chroma, hue] = toLch(color);
  let found = color;
  for (let l = lightness; contrast(found, background) < ratio && l > 0.05 && l < 0.98; l += step)
    found = fromLch([l, chroma, hue]);
  return found;
}

const ACCENTS = ["accent1", "accent2", "accent3", "accent4", "accent5", "accent6"] as const;
/** The colours of a theme part, by the name a slide or a page gives them. */
export type Slots = Readonly<Record<"bg1" | "tx1" | "bg2" | "tx2" | (typeof ACCENTS)[number], Hex>>;

/** What a file already looks like. */
export interface Palette {
  /** The colour its content is drawn in, when that is not the first accent of its theme. */
  readonly accent?: Hex;
  slots: Slots;
  background: Hex;
  headingFont: string;
  bodyFont: string;
}

interface Basis {
  name: string;
  accent: Hex;
  background: Hex;
  headingFont: string;
  bodyFont: string;
  /** Those of the file the design is for, when it has some. */
  slots: Slots | undefined;
  /** The data colours are the accents of the file. */
  adopted: boolean;
}

/** The accents of a file as data colours: those that can be told from the background and from one another. */
function accentsOf(slots: Slots, accent: Hex, background: Hex): Hex[] {
  const accents = [accent, ...ACCENTS.map((slot) => slots[slot])];
  const kept = accents.filter(
    (hex, i) =>
      contrast(hex, background) >= 1.4 && accents.slice(0, i).every((other) => difference(hex, other) >= 6),
  );
  return kept.length >= 3 ? kept : seriesFor(accent, toLch(background)[0] < 0.5);
}

function build({ name, accent, background, headingFont, bodyFont, slots, adopted }: Basis): Theme {
  const [paper, paperChroma, paperHue] = toLch(background);
  const dark = paper < 0.5;
  // What is not in the accent has a touch of it on white, of the background on a dark one.
  const [, chroma, hue] = toLch(dark ? background : accent);
  const tint = Math.min(1, chroma / (dark ? 0.03 : 0.1));
  const neutral = (lightness: number, c: number): Hex => fromLch([lightness, c * tint, hue]);
  // A wash is so much darker, or lighter, than the background; near black the eye needs a larger step.
  const base = dark ? Math.max(0.17, paper) : paper;
  const step = (away: number): number => (dark ? base + away : base - away);
  const wash = (away: number, c: number): Hex => neutral(step(away), c);
  const grey = (away: number, c: number): Hex =>
    paperChroma > 0.02 ? fromLch([step(away), paperChroma, paperHue]) : wash(away, c);
  const on = (color: Hex, ratio = 4.5): Hex => legible(color, background, ratio, dark ? 0.02 : -0.02);
  const series = slots && adopted ? accentsOf(slots, accent, background) : seriesFor(accent, dark);
  const faded = (kept: number): Hex => shade(series[0] ?? accent, kept, dark ? 0 : 1 - kept);
  const darker = legible(shade(accent, 0.75), "FFFFFF", 6, -0.02);
  const deep = adopted && contrast(accent, "FFFFFF") >= 4.5 ? accent : darker;
  const written = slots && contrast(slots.tx1, background) >= 7 ? slots.tx1 : null;
  const ink = written ?? (dark ? neutral(0.97, 0.006) : neutral(0.27, 0.022));
  const design = {
    accentInk: on(accent),
    accentSoft: dark ? wash(0.14, 0.07) : wash(0.07, 0.035),
    accentFaint: dark ? wash(0.05, 0.035) : wash(0.025, 0.012),
    accentDeep: dark ? wash(0.07, 0.05) : deep,
    surface: dark ? grey(0.06, 0.03) : grey(0.035, 0.008),
    inkSoft: dark ? neutral(0.84, 0.015) : neutral(0.43, 0.022),
    muted: on(dark ? neutral(0.7, 0.02) : neutral(0.55, 0.02), 4),
    rule: dark ? grey(0.18, 0.03) : grey(0.11, 0.012),
    quiet: dark ? grey(0.3, 0.02) : grey(0.2, 0.014),
  };
  const accents = ACCENTS.map((slot, i) => [slot, series[i % series.length] ?? accent]);
  const { surface, inkSoft, accentInk } = design;
  const own = { bg1: background, tx1: ink, bg2: surface, tx2: dark ? inkSoft : accentInk };
  return {
    ...design,
    name,
    dark,
    accent,
    background,
    ink,
    positive: dark ? "4CC38A" : "157F4C",
    negative: dark ? "FF8B82" : "BF3A36",
    warning: dark ? "F2B84B" : "9A6700",
    series,
    past: dark ? [faded(0.4), faded(0.55), faded(0.75)] : [faded(0.2), faded(0.4), faded(0.6)],
    slots: slots ?? { ...own, ...(Object.fromEntries(accents) as Omit<Slots, keyof typeof own>) },
    headingFont,
    bodyFont,
    monoFont: MONO,
  };
}

/** The same look on white paper: documents and workbooks have no dark background. */
export function onPaper(theme: Theme): Theme {
  if (!theme.dark) return theme;
  const accent = legible(theme.accent, "FFFFFF", 4.5, -0.02);
  return build({ ...theme, accent, background: "FFFFFF", slots: undefined, adopted: false });
}

const THEME_FIELDS = {
  name: ["preset", "style", "theme"],
  accent: ["color", "colour", "brand", "primary"],
  font: ["body_font"],
  heading_font: ["title_font"],
} satisfies Aliases;

/** A theme from its name, a brand colour, or {accent, font, heading_font}; an unknown name is reported. A file that has a look keeps what is not asked. */
export function readTheme(given: unknown, notes: Notes, file?: Palette): Theme {
  const fields = isFields(given) ? rename(given, THEME_FIELDS, notes, "theme.") : { name: given };
  const text = (key: keyof typeof THEME_FIELDS): string => plainText(fields[key]).trim();
  const body = text("font");
  const fonts = {
    headingFont: text("heading_font") || body || file?.headingFont || FONT,
    bodyFont: body || file?.bodyFont || FONT,
  };
  const wanted = text("name");
  const names = Object.entries(LOOKS);
  const folded = fold(wanted);
  const color = readColor(text("accent"));
  if (text("accent") && !color)
    notes.warn(`theme.accent '${text("accent")}' is not understood: give a colour like '#00693C'`);
  const direct = names.find(([name, look]) => name === folded || look.aliases.includes(folded));
  const asColor = direct || !wanted ? null : readColor(wanted);
  const near =
    direct || !wanted || asColor
      ? undefined
      : names.find(([name]) => name === nearest(folded, Object.keys(LOOKS)));
  const [name, look] = direct ?? near ?? names[0] ?? ["corporate", { accent: "1F5FAE" as Hex, aliases: [] }];
  if (wanted && !direct && !asColor) {
    if (near) notes.fix(`theme '${wanted}' read as '${name}'`);
    else
      notes.warn(
        `theme '${wanted}' is unknown: '${name}' used (themes: ${Object.keys(LOOKS).join(", ")}, or a colour like '#00693C')`,
      );
  }
  const accent = color ?? asColor;
  if (file && !accent && !wanted) {
    const { slots, background } = file;
    const visible = [file.accent, ...ACCENTS.map((slot) => slots[slot])].find(
      (hex) => hex !== undefined && contrast(hex, background) >= 1.6,
    );
    const own = visible ?? slots.accent1;
    return build({ ...fonts, name: "file", accent: own, background, slots, adopted: true });
  }
  const chosen = accent ?? look.accent;
  const background = file?.background ?? look.background ?? "FFFFFF";
  const design = { ...fonts, name: accent ? "custom" : name, accent: chosen, background };
  return build({ ...design, slots: file?.slots, adopted: false });
}
