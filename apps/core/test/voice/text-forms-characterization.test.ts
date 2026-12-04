// SPDX-License-Identifier: MIT
/** apps/core/test/voice/text-forms-characterization.test.ts — how the voice texts read letters, digits, case and accents: one `form → outcome` table per reader. */
import { describe, expect, it } from "vitest";

import { estBruit } from "../../src/voice/filtre";
import { estPrononcable } from "../../src/voice/texte";

/** JSON text with every character outside printable ASCII written as an escape, so the tables stay readable. */
function ascii(v: unknown): string {
  return (JSON.stringify(v) ?? "undefined").replace(
    /[^\x20-\x7e]/gu,
    (c) => `\\u{${(c.codePointAt(0) ?? 0).toString(16)}}`,
  );
}

function table(rows: readonly (readonly [string, unknown])[]): string {
  return rows.map(([form, result]) => `${form} → ${ascii(result)}`).join("\n");
}

/** Characters whose class differs between Unicode versions or between case, compatibility and accent foldings. */
const CHARACTERS: readonly (readonly [string, string])[] = [
  ["ascii letter", "a"],
  ["accented letter", "\u{e9}"],
  ["sharp s", "\u{df}"],
  ["ligature fi", "\u{fb01}"],
  ["fullwidth A", "\u{ff21}"],
  ["arabic-indic digit", "\u{661}"],
  ["superscript two", "\u{b2}"],
  ["roman numeral", "\u{2167}"],
  ["Unicode 16 Garay letter", "\u{10d50}"],
  ["Unicode 16 Cyrillic letter", "\u{1c89}"],
  ["combining acute alone", "\u{301}"],
  ["enclosing circle", "\u{20dd}"],
  ["underscore", "_"],
  ["emoji", "\u{1f600}"],
  ["fullwidth digit", "\u{ff11}"],
];

describe("voice: speakable text and transcription noise", () => {
  it("a two-character text of one class is speakable when the class holds letters or digits", () => {
    const rows = CHARACTERS.map(([form, c]): [string, unknown] => [form, estPrononcable(`${c}${c}`)]);
    expect(table(rows)).toMatchInlineSnapshot(`
      "ascii letter → true
      accented letter → true
      sharp s → true
      ligature fi → true
      fullwidth A → true
      arabic-indic digit → true
      superscript two → true
      roman numeral → true
      Unicode 16 Garay letter → false
      Unicode 16 Cyrillic letter → false
      combining acute alone → false
      enclosing circle → false
      underscore → false
      emoji → false
      fullwidth digit → true"
    `);
  });

  it("noise: characters alone, known phrases in other foldings, short formulas, loops", () => {
    const rows: [string, unknown][] = CHARACTERS.map(([form, c]): [string, unknown] => [
      `two ${form}`,
      estBruit(`${c}${c}`, -0.1, 0.1),
    ]);
    const phrases: [string, string][] = [
      ["known phrase", "Merci d'avoir regard\u{e9} cette vid\u{e9}o !"],
      ["known phrase upper case", "MERCI D'AVOIR REGARD\u{c9} CETTE VID\u{c9}O !"],
      ["known phrase decomposed accents", "Merci d'avoir regarde\u{301} cette vide\u{301}o !"],
      ["you", "you"],
      ["you fullwidth", "\u{ff59}\u{ff4f}\u{ff55}"],
      ["YOU fullwidth", "\u{ff39}\u{ff2f}\u{ff35}"],
      ["you with an enclosing mark", "you\u{20dd}"],
      ["thank you with ligature-free text", "Thank you."],
      ["formula", "Merci beaucoup"],
      ["formula accents", "\u{c0} tr\u{e8}s vite"],
      ["formula with sharp s", "Merci beaucoup \u{df}"],
      ["formula fullwidth", "\u{ff4d}\u{ff45}\u{ff52}\u{ff43}\u{ff49}"],
      ["loop", "la la la la la la la"],
      ["loop with sharp s and SS", "Stra\u{df}e strasse STRASSE stra\u{df}e Strasse STRA\u{1e9e}E"],
      ["loop with ligature", "\u{fb01}n fin FIN \u{fb01}n fin FIN"],
      [
        "loop with final sigma",
        "\u{39f}\u{394}\u{39f}\u{3a3} \u{3bf}\u{3b4}\u{3bf}\u{3c2} \u{3bf}\u{3b4}\u{3bf}\u{3c3} \u{39f}\u{394}\u{39f}\u{3a3} \u{3bf}\u{3b4}\u{3bf}\u{3c2} \u{3bf}\u{3b4}\u{3bf}\u{3c3}",
      ],
      ["not a loop", "un deux trois quatre cinq six"],
    ];
    for (const [form, text] of phrases) {
      rows.push([`${form}, clear signal`, estBruit(text, -0.1, 0.1)]);
      rows.push([`${form}, doubtful signal`, estBruit(text, -0.9, 0.9)]);
    }
    expect(table(rows)).toMatchInlineSnapshot(`
      "two ascii letter → false
      two accented letter → false
      two sharp s → false
      two ligature fi → false
      two fullwidth A → false
      two arabic-indic digit → false
      two superscript two → false
      two roman numeral → false
      two Unicode 16 Garay letter → true
      two Unicode 16 Cyrillic letter → true
      two combining acute alone → true
      two enclosing circle → true
      two underscore → true
      two emoji → true
      two fullwidth digit → false
      known phrase, clear signal → true
      known phrase, doubtful signal → true
      known phrase upper case, clear signal → true
      known phrase upper case, doubtful signal → true
      known phrase decomposed accents, clear signal → true
      known phrase decomposed accents, doubtful signal → true
      you, clear signal → true
      you, doubtful signal → true
      you fullwidth, clear signal → true
      you fullwidth, doubtful signal → true
      YOU fullwidth, clear signal → true
      YOU fullwidth, doubtful signal → true
      you with an enclosing mark, clear signal → false
      you with an enclosing mark, doubtful signal → false
      thank you with ligature-free text, clear signal → true
      thank you with ligature-free text, doubtful signal → true
      formula, clear signal → false
      formula, doubtful signal → true
      formula accents, clear signal → false
      formula accents, doubtful signal → true
      formula with sharp s, clear signal → false
      formula with sharp s, doubtful signal → false
      formula fullwidth, clear signal → false
      formula fullwidth, doubtful signal → true
      loop, clear signal → true
      loop, doubtful signal → true
      loop with sharp s and SS, clear signal → true
      loop with sharp s and SS, doubtful signal → true
      loop with ligature, clear signal → true
      loop with ligature, doubtful signal → true
      loop with final sigma, clear signal → true
      loop with final sigma, doubtful signal → true
      not a loop, clear signal → false
      not a loop, doubtful signal → false"
    `);
  });
});
