// SPDX-License-Identifier: MIT
/** packages/office/src/text/measure.ts — width of a text and the lines it takes, without a layout engine: advance widths of Calibri (those of Carlito, its free metric twin), scaled for other typefaces. */

/** Advance widths of the characters U+0020 to U+007E, in 2048ths of the font size. */
const REGULAR: readonly number[] = [
  463, 667, 821, 1020, 1038, 1464, 1397, 452, 621, 621, 1020, 1020, 511, 627, 517, 791, 1038, 1038, 1038,
  1038, 1038, 1038, 1038, 1038, 1038, 1038, 548, 548, 1020, 1020, 1020, 949, 1831, 1185, 1114, 1092, 1260,
  1000, 941, 1292, 1276, 516, 653, 1064, 861, 1751, 1322, 1356, 1058, 1378, 1112, 941, 998, 1314, 1162, 1822,
  1063, 998, 959, 628, 791, 628, 1020, 1020, 596, 981, 1076, 866, 1076, 1019, 625, 964, 1076, 470, 490, 931,
  470, 1636, 1076, 1080, 1076, 1076, 714, 801, 686, 1076, 925, 1464, 887, 927, 809, 644, 943, 644, 1020,
];
const BOLD: readonly number[] = [
  463, 667, 898, 1020, 1038, 1493, 1443, 478, 638, 638, 1020, 1020, 528, 627, 547, 880, 1038, 1038, 1038,
  1038, 1038, 1038, 1038, 1038, 1038, 1038, 565, 565, 1020, 1020, 1020, 949, 1840, 1241, 1148, 1084, 1291,
  999, 940, 1305, 1292, 546, 678, 1120, 866, 1790, 1349, 1385, 1090, 1405, 1153, 968, 1014, 1337, 1211, 1856,
  1128, 1064, 979, 665, 880, 665, 1020, 1020, 615, 1011, 1099, 857, 1099, 1031, 648, 971, 1099, 503, 523, 983,
  503, 1666, 1099, 1101, 1099, 1099, 728, 817, 710, 1099, 969, 1526, 941, 970, 814, 704, 973, 704, 1020,
];
/** Characters beyond ASCII whose width is not their base letter's: character, regular width, bold width. */
const OTHERS = new Map<string, readonly [number, number]>(
  "¡667,667 ¢1020,1020 £1038,1038 ¥1038,1038 §1020,1020 ©1709,1709 «1049,1103 ¬1020,1020 ®1038,1038 °694,701 ±1020,1020 ²688,692 ³685,688 µ1126,1154 ·517,548 ¹504,517 »1049,1103 ¼1303,1347 ½1375,1415 ¾1383,1437 ¿949,949 Æ1563,1588 Ð1279,1309 ×1020,1020 Ø1359,1394 Þ1058,1090 ß1080,1136 æ1583,1587 ð1076,1099 ÷1020,1020 ø1084,1114 þ1076,1099 đ1130,1165 ı470,503 Ł880,886 ł507,540 Œ1775,1790 œ1740,1726 –1020,1020 —1854,1854 ‘511,528 ’511,528 ‚511,528 “857,891 ”857,891 „857,891 †1020,1020 ‡1020,1020 •1020,1020 …1414,1457 ‰2126,2174 ‹694,705 ›694,705 €1038,1038 ™1444,1475 ←1854,1854 ↑1854,1854 →1854,1854 ↓1854,1854 −1020,1020 ≈1020,1020 ≤1020,1020 ≥1020,1020 ▲1038,1038 ▼1038,1038"
    .split(" ")
    .map((entry) => {
      const [regular = 0, bold = 0] = entry.slice(1).split(",").map(Number);
      return [entry.charAt(0), [regular, bold]];
    }),
);
/** Mean width of other typefaces against Calibri; an unknown one is counted a little wider, never narrower. */
const FACTORS: Readonly<Record<string, number>> = {
  calibri: 1,
  carlito: 1,
  "calibri light": 1,
  candara: 1.03,
  corbel: 1.02,
  garamond: 0.94,
  "times new roman": 0.99,
  cambria: 1.06,
  aptos: 1.08,
  "aptos display": 1.06,
  "segoe ui": 1.09,
  arial: 1.1,
  helvetica: 1.1,
  "helvetica neue": 1.1,
  "liberation sans": 1.1,
  inter: 1.18,
  poppins: 1.24,
  "noto sans": 1.15,
  roboto: 1.08,
  "open sans": 1.14,
  "source sans pro": 1.02,
  lato: 1.08,
  montserrat: 1.24,
  georgia: 1.13,
  tahoma: 1.1,
  "trebuchet ms": 1.08,
  "century gothic": 1.2,
  verdana: 1.27,
  consolas: 1.13,
  "courier new": 1.23,
};
/** Line height of Calibri, in font sizes. */
export const LINE_HEIGHT = 1.22;

function characterWidth(character: string, bold: boolean): number {
  const code = character.codePointAt(0) ?? 0;
  if (code >= 0x20 && code < 0x7f) return (bold ? BOLD : REGULAR)[code - 0x20] ?? 0;
  const known = OTHERS.get(character);
  if (known) return known[bold ? 1 : 0];
  if (code === 0xa0) return 463;
  if (code === 0x202f || code === 0x2009) return 330;
  if (
    code >= 0x1100 &&
    /\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}|\p{Extended_Pictographic}/u.test(
      character,
    )
  )
    return 2048;
  if (/\p{M}|\p{Cf}/u.test(character)) return 0;
  const base = character.normalize("NFD").charAt(0);
  return base !== character && base < "\u007f" ? characterWidth(base, bold) : 1100;
}

export interface Face {
  size: number;
  bold?: boolean;
  font?: string;
}

/** Points for one unit of the advance widths. */
const scaleOf = (face: Face): number =>
  (face.size / 2048) * (FACTORS[(face.font ?? "calibri").toLowerCase()] ?? 1.12);

/** Width of a text on one line, in points. */
export function textWidth(text: string, face: Face): number {
  let units = 0;
  for (const character of text) units += characterWidth(character, face.bold ?? false);
  return units * scaleOf(face);
}

/** The start of a text that holds in `width` points, one character at least. */
function startWithin(text: string, width: number, face: Face): string {
  const most = width / scaleOf(face);
  let [end, units] = [0, 0];
  for (const character of text) {
    units += characterWidth(character, face.bold ?? false);
    if (end > 0 && units > most) break;
    end += character.length;
  }
  return text.slice(0, end);
}

/** The lines a text takes within `width` points; a word longer than the line is cut. */
export function wrapText(text: string, width: number, face: Face): string[] {
  const lines: string[] = [];
  const space = textWidth(" ", face);
  for (const paragraph of text.split("\n")) {
    let line = "";
    let used = 0;
    for (const word of paragraph.split(/[ \t]+/u)) {
      const length = textWidth(word, face);
      if (line && used + space + length > width) {
        lines.push(line);
        line = "";
        used = 0;
      }
      line = line ? `${line} ${word}` : word;
      used += (used ? space : 0) + length;
      while (used > width) {
        const kept = startWithin(line, width, face);
        if (kept === line) break;
        lines.push(kept);
        line = line.slice(kept.length);
        used -= textWidth(kept, face);
      }
    }
    lines.push(line);
  }
  return lines;
}

/** Height a text takes within `width`, in points. */
export const textHeight = (text: string, width: number, face: Face, spacing = 1): number =>
  wrapText(text, width, face).length * face.size * LINE_HEIGHT * spacing;

/** The largest size of `sizes` (descending) for which `height` holds everything `measure` counts; the smallest one when none does. */
export function fitSize(sizes: readonly number[], height: number, measure: (size: number) => number): number {
  return sizes.find((size) => measure(size) <= height) ?? sizes.at(-1) ?? 12;
}
