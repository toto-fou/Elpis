// SPDX-License-Identifier: MIT
/** apps/core/test/images/text-forms-characterization.test.ts — how image download names, captions and enriched prompts read letters, digits and blanks: one `form → outcome` table per reader. */
import { describe, expect, it } from "vitest";

import { clean } from "../../src/images/enrichissement";
import { caption } from "../../src/images/messages";
import { downloadName } from "../../src/images/routes";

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

describe("images: download names, captions and enriched prompts", () => {
  it("download name: letters and digits kept, anything else one dash", () => {
    const rows = CHARACTERS.map(([form, c]): [string, unknown] => [
      form,
      downloadName(`x${c}y z`, 7, "image/png"),
    ]);
    expect(table(rows)).toMatchInlineSnapshot(`
      "ascii letter → "xay-z-7.png"
      accented letter → "x\\u{e9}y-z-7.png"
      sharp s → "x\\u{df}y-z-7.png"
      ligature fi → "x\\u{fb01}y-z-7.png"
      fullwidth A → "x\\u{ff21}y-z-7.png"
      arabic-indic digit → "x\\u{661}y-z-7.png"
      superscript two → "x\\u{b2}y-z-7.png"
      roman numeral → "x\\u{2167}y-z-7.png"
      Unicode 16 Garay letter → "x\\u{10d50}y-z-7.png"
      Unicode 16 Cyrillic letter → "x\\u{1c89}y-z-7.png"
      combining acute alone → "x-y-z-7.png"
      enclosing circle → "x-y-z-7.png"
      underscore → "x-y-z-7.png"
      emoji → "x-y-z-7.png"
      fullwidth digit → "x\\u{ff11}y-z-7.png""
    `);
  });

  it("caption and enriched prompt: blanks between words", () => {
    const blanks: [string, string][] = [
      ["spaces and tabs", " a \t b \n c "],
      ["no-break space", "a\u{a0}b"],
      ["ideographic space", "a\u{3000}b"],
      ["line separator", "a\u{2028}b"],
      ["next line", "a\u0085b"],
      ["file separators U+001C..U+001F", "a\u001cb\u001dc\u001ed\u001fe"],
      ["zero width no-break space", "a\u{feff}b"],
      ["zero width space", "a\u{200b}b"],
      ["vertical tab and form feed", "a\u000bb\u000cc"],
    ];
    const rows = blanks.flatMap(([form, text]): [string, unknown][] => [
      [`caption ${form}`, caption(text, 1)],
      [`enriched ${form}`, clean(`${text} long enough prompt`, "orig")],
    ]);
    expect(table(rows)).toMatchInlineSnapshot(`
      "caption spaces and tabs → "[Image g\\u{e9}n\\u{e9}r\\u{e9}e : \\u{ab} a b c \\u{bb}]"
      enriched spaces and tabs → "a b c long enough prompt"
      caption no-break space → "[Image g\\u{e9}n\\u{e9}r\\u{e9}e : \\u{ab} a b \\u{bb}]"
      enriched no-break space → "a b long enough prompt"
      caption ideographic space → "[Image g\\u{e9}n\\u{e9}r\\u{e9}e : \\u{ab} a b \\u{bb}]"
      enriched ideographic space → "a b long enough prompt"
      caption line separator → "[Image g\\u{e9}n\\u{e9}r\\u{e9}e : \\u{ab} a b \\u{bb}]"
      enriched line separator → "a b long enough prompt"
      caption next line → "[Image g\\u{e9}n\\u{e9}r\\u{e9}e : \\u{ab} a b \\u{bb}]"
      enriched next line → "a b long enough prompt"
      caption file separators U+001C..U+001F → "[Image g\\u{e9}n\\u{e9}r\\u{e9}e : \\u{ab} a\\u001cb\\u001dc\\u001ed\\u001fe \\u{bb}]"
      enriched file separators U+001C..U+001F → "a\\u001cb\\u001dc\\u001ed\\u001fe long enough prompt"
      caption zero width no-break space → "[Image g\\u{e9}n\\u{e9}r\\u{e9}e : \\u{ab} a\\u{feff}b \\u{bb}]"
      enriched zero width no-break space → "a\\u{feff}b long enough prompt"
      caption zero width space → "[Image g\\u{e9}n\\u{e9}r\\u{e9}e : \\u{ab} a\\u{200b}b \\u{bb}]"
      enriched zero width space → "a\\u{200b}b long enough prompt"
      caption vertical tab and form feed → "[Image g\\u{e9}n\\u{e9}r\\u{e9}e : \\u{ab} a b c \\u{bb}]"
      enriched vertical tab and form feed → "a b c long enough prompt""
    `);
  });
});
