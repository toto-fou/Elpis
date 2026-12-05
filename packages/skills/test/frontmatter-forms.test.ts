// SPDX-License-Identifier: MIT
/** packages/skills/test/frontmatter-forms.test.ts — how a skill's frontmatter reads, one written form at a time: the text a value gives, whether it counts as given (`name: no` falls back to the folder), its JSON; then line ends, names and slugs. */
import { describe, expect, it } from "vitest";

import {
  frontmatterEnObjet,
  parseFrontmatterBlock,
  parseValue,
  slugifyName,
  splitFrontmatter,
  strFrontmatter,
  validateFrontmatter,
  veriteFrontmatter,
} from "../src";

/** Row builder: keeps each row on its own line. */
const r = (raw: string, text: string, given: boolean, json: string): [string, string, boolean, string] => [
  raw,
  text,
  given,
  json,
];

const VALUES: [string, string, boolean, string][] = [
  r("text", "text", true, '"text"'),
  r("1.0", "1.0", true, "1"),
  r("1.50", "1.5", true, "1.5"),
  r("1.10", "1.1", true, "1.1"),
  r("2.5", "2.5", true, "2.5"),
  r(".5", "0.5", true, "0.5"),
  r("5.", "5.0", true, "5"),
  r("1e3", "1000.0", true, "1000"),
  r("1E3", "1000.0", true, "1000"),
  r("-0.0", "-0.0", false, "0"),
  r("0.0", "0.0", false, "0"),
  r("0", "0", false, "0"),
  r("007", "7", true, "7"),
  r("+3", "3", true, "3"),
  r("-0", "0", false, "0"),
  r("42", "42", true, "42"),
  r("true", "true", true, "true"),
  r("True", "true", true, "true"),
  r("yes", "true", true, "true"),
  r("no", "false", false, "false"),
  r("false", "false", false, "false"),
  r("null", "null", false, "null"),
  r("~", "null", false, "null"),
  r("", "", false, '""'),
  r("[a, b]", '["a","b"]', true, '["a","b"]'),
  r("[]", "[]", false, "[]"),
  r("{a: 1.0, b: x}", '{"a":1,"b":"x"}', true, '{"a":1,"b":"x"}'),
  r("{}", "{}", false, "{}"),
  r("{a: b}", '{"a":"b"}', true, '{"a":"b"}'),
];

const BLOCKS: [string, string][] = [
  ["a: 1\u2028b: 2", '{"a":"1\u2028b: 2"}'],
  ["a: 1\u000bb: 2", '{"a":"1\\u000bb: 2"}'],
  ["a: 1\u0085b: 2", '{"a":"1\u0085b: 2"}'],
  ["a: 1\rb: 2", '{"a":1,"b":2}'],
  ["a: 1\r\nb: 2", '{"a":1,"b":2}'],
  ["metadata:\n  version: 1.0\n  n: 0\n  off: false", '{"metadata":{"version":1,"n":0,"off":false}}'],
];

const NAMES: [string, string[]][] = [
  ["0", []],
  ["no", []],
  [
    "[a, b]",
    [
      "name : minuscules a-z, chiffres et '-' uniquement, sans '-' en tête/fin ni '--' consécutifs",
      "name doit être identique au nom du dossier (« dossier »)",
    ],
  ],
  [
    "{a: b}",
    [
      "name : minuscules a-z, chiffres et '-' uniquement, sans '-' en tête/fin ni '--' consécutifs",
      "name doit être identique au nom du dossier (« dossier »)",
    ],
  ],
  [
    "1.0",
    [
      "name : minuscules a-z, chiffres et '-' uniquement, sans '-' en tête/fin ni '--' consécutifs",
      "name doit être identique au nom du dossier (« dossier »)",
    ],
  ],
  ["yes", ["name doit être identique au nom du dossier (« dossier »)"]],
  ["null", []],
];

const SLUGS: [string, string][] = [
  ["\u00c9t\u00e9 Caf\u00e9", "ete-cafe"],
  ["\ufb01le \uff26\uff55\uff4c\uff4c", "file-full"],
  ["a \u0301b", "a-b"],
  ["\u0130stanbul", "istanbul"],
  ["x\ud835\udc00y", "xay"],
  ["\u216b \u2460", "xii-1"],
];

describe("frontmatter value forms", () => {
  it.each(VALUES)("%j", (raw, text, given, json) => {
    const v = parseValue(raw);
    expect([strFrontmatter(v), veriteFrontmatter(v), JSON.stringify(frontmatterEnObjet(v))]).toEqual([
      text,
      given,
      json,
    ]);
  });

  it.each(BLOCKS)("block %j", (block, json) => {
    expect(JSON.stringify(frontmatterEnObjet(parseFrontmatterBlock(block)))).toBe(json);
  });

  it.each(NAMES)("name: %s", (raw, errors) => {
    expect(
      validateFrontmatter(
        new Map([
          ["name", parseValue(raw)],
          ["description", "d"],
        ]),
        { dirName: "dossier" },
      ),
    ).toEqual(errors);
  });

  it.each(SLUGS)("slug of %j", (name, slug) => {
    expect(slugifyName(name)).toBe(slug);
  });
});

describe("the `---` line of a frontmatter: the characters allowed after the dashes", () => {
  // The separators FS and US (U+001C, U+001F), three white space characters (space, U+0085, U+3000) and U+FEFF.
  it.each([
    ["\x1c", ["name"]],
    ["\x1f", ["name"]],
    [" ", ["name"]],
    ["\x85", ["name"]],
    ["\u3000", ["name"]],
    ["\ufeff", []],
  ])("---%j", (c, keys) => {
    expect([...splitFrontmatter(`---${c}\nname: x\n---\nbody`)[0].keys()]).toEqual(keys);
  });
});
