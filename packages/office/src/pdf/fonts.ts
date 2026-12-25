// SPDX-License-Identifier: MIT
/** packages/office/src/pdf/fonts.ts — the fonts a PDF is drawn with: free ones of the machine, as wide as those that Office files name. */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { FontAnswer, FontProvider, FontRequest } from "reamkit";

import { OfficeError } from "../input/error";

/** Where Debian and Ubuntu put them. */
const FONTS = "/usr/share/fonts/truetype";
/** Plain, bold, italic, bold and italic. */
type Faces = readonly [string, string, string, string];

const faces = (family: string): Faces => [
  `${family}-Regular.ttf`,
  `${family}-Bold.ttf`,
  `${family}-Italic.ttf`,
  `${family}-BoldItalic.ttf`,
];
const SANS = faces("liberation/LiberationSans");
const SYMBOLS: Faces = [
  "dejavu/DejaVuSans.ttf",
  "dejavu/DejaVuSans-Bold.ttf",
  "dejavu/DejaVuSans.ttf",
  "dejavu/DejaVuSans-Bold.ttf",
];
/** The first whose pattern is in the name a file gives. */
const TWINS: readonly (readonly [RegExp, Faces])[] = [
  [/symbol|emoji|dingbat|dejavu|verdana/iu, SYMBOLS],
  [/calibri|carlito|aptos|candara|corbel/iu, faces("crosextra/Carlito")],
  [/cambria|caladea/iu, faces("crosextra/Caladea")],
  [/courier|consol|mono|cousine|menlo/iu, faces("liberation/LiberationMono")],
  [
    /times|(?<!sans.?)serif|georgia|garamond|tinos|roman|palatino|book|century/iu,
    faces("liberation/LiberationSerif"),
  ],
];
const EMOJI = "ancient-scripts/Symbola_hint.ttf";
/** Writing systems and signs that DejaVu draws. */
const DRAWN = new Set(["arabic", "hebrew", "symbols1", "symbols2", "math"]);

const read = new Map<string, Uint8Array>();

function bytesOf(name: string): Uint8Array {
  let bytes = read.get(name);
  if (bytes === undefined) {
    try {
      bytes = readFileSync(join(FONTS, name));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      throw new OfficeError(`the fonts of the PDF are not installed on this server (${name})`, {
        code: "fonts_missing",
        fix: "tell the user, who can ask their administrator",
      });
    }
    read.set(name, bytes);
  }
  return bytes;
}

function resolve({ family, script, bold, italic }: FontRequest): FontAnswer {
  // They are drawn in black; without their font the page is still drawn, and its answer tells which signs are not.
  if (script === "emoji")
    return existsSync(join(FONTS, EMOJI))
      ? { kind: "bytes", bytes: bytesOf(EMOJI), faceName: EMOJI, providerId: "machine" }
      : { kind: "none" };
  if (script && !DRAWN.has(script)) return { kind: "none" };
  const wanted = script
    ? SYMBOLS
    : (TWINS.find(([pattern]) => pattern.test(family ?? "Calibri"))?.[1] ?? SANS);
  const name = wanted[bold ? (italic ? 3 : 1) : italic ? 2 : 0];
  return { kind: "bytes", bytes: bytesOf(name), faceName: name, providerId: "machine" };
}

export const machineFonts: FontProvider = {
  id: "machine",
  resolve: (request) => Promise.resolve().then(() => resolve(request)),
};
