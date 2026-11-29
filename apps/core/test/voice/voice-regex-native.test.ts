// SPDX-License-Identifier: MIT
/** apps/core/test/voice/voice-regex-native.test.ts — voice text clean-up and noise filter on native Unicode regexps; expected values are the results of the former Python-`re` port, pinned. */
import { describe, expect, it } from "vitest";

import { estBruit } from "../../src/voice/filtre";
import { pourLaVoix } from "../../src/voice/texte";

const TEXTES = [
  "<THINK>x\ny</think>Bonjour",
  "avant ```py\nprint(1)\n``` après",
  "ouvert ```js\ncode sans fin",
  "~~~\nx\n~~~ fin",
  "un `code` et ![img](u.png) et [lien](http://x.y/z)",
  '<div class="a">x</div> <br/> <é>',
  "# Titre\n  ## Autre\n> cité\n- item\n* item2\n+ item3\n1. un\n12) deux",
  "| a | b |\n|---|---|\n| 1 | 2 |",
  "~~barré~~ **gras** *ital* _und_ a*b*c snake_case_name",
  "---\n***\n___\n",
  "note[^1] fin",
  "😀 ☀ ✓ ⌀ ⬀ ‍️ ok",
  "20 °C, 5 % et 3€ ou 4 $ a & b a -> b a --> c a => d • ▪ →",
  "voir https://exemple.org/a?b=1, www.x.fr/p ou @https://x.y",
  "٣ °C et ٥٪ 7 € 9 %",
  "Bloc de code. Bloc de code.\n\nBloc de code. Tableau. Tableau.",
  "mot  \t\n  mot ,  et .",
  "ligne sep　ids",
  "ré́sumé é",
];

const ATTENDU: readonly (readonly [string, string])[] = [
  ["Bonjour", "Bonjour"],
  ["avant Bloc de code. après", "avant Bloc de code."],
  ["ouvert Bloc de code.", "ouvert Bloc de code."],
  ["Bloc de code. fin", "Bloc de code. fin"],
  ["un code et et lien", "un code et et lien"],
  ["x <é>", "x <é>"],
  ["Titre Autre cité item item2 item3 un deux", "Titre Autre cité ite"],
  ["Tableau.", "Tableau."],
  ["barré gras ital und a*b*c snake_case_name", "barré gras ital und"],
  ["", ""],
  ["note fin", "note fin"],
  ["ok", "ok"],
  [
    "20 degrés, 5 pour cent et 3 euros ou 4 dollars a et b a vers b a vers c a vers d",
    "20 degrés, 5 pour ce",
  ],
  ["voir lien lien ou @https://x.y", "voir lien lien ou @h"],
  ["٣ degrés et ٥٪ 7 euros 9 pour cent", "٣ degrés et ٥٪ 7 eur"],
  ["Bloc de code. Tableau.", "Bloc de code."],
  ["mot mot, et.", "mot mot, et."],
  ["ligne sep ids", "ligne sep ids"],
  ["ré́sumé é", "ré́sumé é"],
];
const BRUIT: readonly boolean[] = [true, true, false, false, true];

describe("voice regexps", () => {
  it("pourLaVoix gives the former results (whole text and cut at 20)", () => {
    TEXTES.forEach((t, i) => {
      expect([pourLaVoix(t), pourLaVoix(t, 20)], JSON.stringify(t)).toEqual(ATTENDU[i]);
    });
  });

  it("estBruit counts Unicode word characters like Python \\w", () => {
    const textes = [
      "bonjour bonjour bonjour bonjour bonjour bonjour",
      "ça va ça va ça va ça va ça va ça",
      "é\u0301é\u0301 ab cd ef gh ij kl",
      "hello_world foo",
      "x",
    ];
    expect(textes.map((t) => estBruit(t))).toEqual(BRUIT);
  });

  it.each<[string, string]>([
    ["a --> b", "a vers b"],
    ["a --!> b", "a vers b"],
    ["a->b", "a vers b"],
    ["a => b", "a vers b"],
    ["a --! b", "a --! b"],
    ["a -!> b", "a -!> b"],
    ["<!-- note -->", "<!-- note vers"],
    ["<!-- note --!> fin", "<!-- note vers fin"],
  ])("pourLaVoix reads both comment-style arrow ends as an arrow: %j", (text, expected) => {
    expect(pourLaVoix(text)).toBe(expected);
  });
});
