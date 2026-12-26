// SPDX-License-Identifier: MIT
/** packages/office/src/design/color.ts — colours as six hexadecimal digits, reasoned about in OKLCH (lightness, chroma, hue as the eye sees them). */

export type Hex = string;
type Lch = readonly [lightness: number, chroma: number, hue: number];

const NAMES: Readonly<Record<string, Hex>> = {
  black: "000000",
  white: "FFFFFF",
  red: "C8433F",
  green: "1E8449",
  blue: "1F5FAE",
  navy: "1B2F5B",
  orange: "D9711C",
  yellow: "D9A006",
  purple: "7A3E8E",
  violet: "7A4FBF",
  teal: "0E8A7B",
  gray: "6B7280",
  grey: "6B7280",
  brown: "8A5A2B",
  pink: "C2417C",
  turquoise: "0E9B8A",
  gold: "B8860B",
  bordeaux: "7B1E3A",
  noir: "000000",
  blanc: "FFFFFF",
  rouge: "C8433F",
  vert: "1E8449",
  bleu: "1F5FAE",
  marine: "1B2F5B",
  jaune: "D9A006",
  gris: "6B7280",
  marron: "8A5A2B",
  rose: "C2417C",
  or: "B8860B",
};

/** "#0b6", "0B6623", "rgb(11, 102, 35)", "blue" → "0B6623"; null when it is no colour. */
export function readColor(value: unknown): Hex | null {
  if (typeof value !== "string") return null;
  const text = value.trim().toLowerCase();
  const short = /^#?([0-9a-f])([0-9a-f])([0-9a-f])$/u.exec(text);
  if (short)
    return short
      .slice(1)
      .map((d) => d + d)
      .join("")
      .toUpperCase();
  const full = /^#?([0-9a-f]{6})(?:[0-9a-f]{2})?$/u.exec(text);
  if (full) return (full[1] ?? "").toUpperCase();
  const rgb = /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})/u.exec(text);
  if (rgb) return hexOf(rgb.slice(1).map((n) => Math.min(255, Number(n)) / 255));
  return NAMES[text] ?? null;
}

const channels = (hex: Hex): number[] => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const hexOf = (rgb: readonly number[]): Hex =>
  rgb
    .map((c) =>
      Math.round(Math.min(1, Math.max(0, c)) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")
    .toUpperCase();
const toLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const fromLinear = (c: number): number => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

export function toLch(hex: Hex): Lch {
  const [r = 0, g = 0, b = 0] = channels(hex).map(toLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, Math.hypot(a, bb), Math.atan2(bb, a)];
}

function linearOf([lightness, chroma, hue]: Lch): number[] {
  const a = chroma * Math.cos(hue);
  const b = chroma * Math.sin(hue);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/** The sRGB colour of an OKLCH one; chroma is lowered until the colour exists. */
export function fromLch(color: Lch): Hex {
  const [given, , hue] = color;
  const lightness = Math.min(1, Math.max(0, given));
  let [, chroma] = color;
  for (;;) {
    const rgb = linearOf([lightness, chroma, hue]);
    if (chroma < 0.002 || rgb.every((c) => c >= -0.0005 && c <= 1.0005))
      return hexOf(rgb.map((c) => fromLinear(Math.max(0, c))));
    chroma *= 0.94;
  }
}

/** Hue, saturation and lightness, the space in which Office makes its lighter and darker shades. */
function toHsl(hex: Hex): readonly [hue: number, saturation: number, lightness: number] {
  const [r = 0, g = 0, b = 0] = channels(hex);
  const [high, low] = [Math.max(r, g, b), Math.min(r, g, b)];
  const [spread, lightness] = [high - low, (high + low) / 2];
  if (spread === 0) return [0, 0, lightness];
  const hue =
    high === r ? ((g - b) / spread + 6) % 6 : high === g ? (b - r) / spread + 2 : (r - g) / spread + 4;
  return [hue, spread / (1 - Math.abs(2 * lightness - 1)), lightness];
}

/** The shade Office gives a colour of which it keeps `share` of the lightness: "lighter 80 %" keeps 0.2 and adds 0.8, "darker 25 %" keeps 0.75. */
export function shade(hex: Hex, share: number, added = 0): Hex {
  const [hue, saturation, given] = toHsl(hex);
  const lightness = Math.min(1, given * share + added);
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const channel = (offset: number): number => {
    const place = (offset + hue) % 6;
    const part = place < 1 ? place : place < 3 ? 1 : place < 4 ? 4 - place : 0;
    return lightness - chroma / 2 + chroma * part;
  };
  return hexOf([channel(2), channel(0), channel(4)]);
}

/** What to keep of the lightness of `base`, and what to add, for its shade to be as light as `wanted`, in percent. */
export function shareFor(base: Hex, wanted: Hex): readonly [kept: number, added: number] {
  const [from, to] = [toHsl(base)[2], toHsl(wanted)[2]];
  if (to <= from) return [from === 0 ? 100 : Math.round((100 * to) / from), 0];
  const kept = Math.round((100 * (1 - to)) / (1 - from));
  return [kept, 100 - kept];
}

/** WCAG contrast ratio of two colours. */
export function contrast(a: Hex, b: Hex): number {
  const luminance = (hex: Hex): number => {
    const [r = 0, g = 0, bl = 0] = channels(hex).map(toLinear);
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [high = 0, low = 0] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (high + 0.05) / (low + 0.05);
}

const oklab = (hex: Hex): readonly [number, number, number] => {
  const [lightness, chroma, hue] = toLch(hex);
  return [lightness, chroma * Math.cos(hue), chroma * Math.sin(hue)];
};

/** Perceived distance of two colours (OKLab ×100): under 15, two marks are hard to tell apart. */
export function difference(a: Hex, b: Hex): number {
  const [la, aa, ba] = oklab(a);
  const [lb, ab, bb] = oklab(b);
  return 100 * Math.hypot(la - lb, aa - ab, ba - bb);
}

/** Red-blind and green-blind vision (Machado, Oliveira and Fernandes 2009, full severity), on linear RGB. */
const BLINDNESS = [
  [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998],
  [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881],
] as const;

/** Distance left between two colours for a colour-blind reader: 8 or more keeps neighbours apart. */
export function colorBlindDifference(a: Hex, b: Hex): number {
  const seen = (hex: Hex, m: readonly number[]): Hex => {
    const rgb = channels(hex).map(toLinear);
    return hexOf(
      [0, 3, 6].map((row) =>
        fromLinear(
          Math.max(
            0,
            rgb.reduce((sum, c, i) => sum + c * (m[row + i] ?? 0), 0),
          ),
        ),
      ),
    );
  };
  return Math.min(...BLINDNESS.map((m) => difference(seen(a, m), seen(b, m))));
}

/** White or `dark`, whichever reads better on this fill. */
export const readableOn = (fill: Hex, dark: Hex): Hex =>
  contrast(fill, "FFFFFF") >= 3.6 || contrast(fill, "FFFFFF") >= contrast(fill, dark) ? "FFFFFF" : dark;
