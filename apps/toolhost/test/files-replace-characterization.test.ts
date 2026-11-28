// SPDX-License-Identifier: MIT
/** apps/toolhost/test/files-replace-characterization.test.ts — the file browser's search and replace as a person types it: patterns, templates, case, refusals and guards, through the replacement engine and the replace route. */
import { writeFileSync } from "node:fs";
import path from "node:path";

import { AgentClient } from "@elpis/fichiers";
import { BacTest, PYTHON } from "@elpis/fichiers/test";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { arreterFilsCalcul } from "../src/files/calcul-execution";
import { preparerRemplaceur, remplacerDansTexte } from "../src/files/remplacement";
import { configTest, dossierTemporaire, entetes, hoteTest } from "./aides";
import type { HoteTest } from "./aides";

/** Replaced text and number of replacements, or the refusal the person reads. */
type Outcome = readonly [text: string, count: number] | { readonly error: string };
type Row = readonly [
  query: string,
  replacement: string,
  regex: boolean,
  caseSensitive: boolean,
  text: string,
  outcome: Outcome,
];

const PLAIN_WORDS: readonly Row[] = [
  ["world", "monde", false, true, "Hello world, World and WORLD", ["Hello monde, World and WORLD", 1]],
  ["world", "monde", false, false, "Hello world, World and WORLD", ["Hello monde, monde and monde", 3]],
  ["a.b", "X", false, true, "a.b axb a.b", ["X axb X", 2]],
  ["$5", "$&$1\\1", false, true, "Price: $5, $50", ["Price: $&$1\\1, $&$1\\10", 2]],
  ["café", "tea", false, false, "Café CAFÉ cafe café", ["tea tea cafe tea", 3]],
  ["straße", "road", false, false, "Straße STRASSE strasse", ["road STRASSE strasse", 1]],
  ["i", "I", false, false, "ici \u0130stanbul \u0131l\u0131k", ["IcI Istanbul IlIk", 5]],
  ["k", "K", false, false, "kilo Kelvin \u212A", ["Kilo Kelvin K", 3]],
  ["s", "S", false, false, "sos \u017F", ["SoS S", 3]],
  ["(", ")", false, true, "f(x) (y", ["f)x) )y", 2]],
];

const GROUPS_AND_TEMPLATES: readonly Row[] = [
  [
    "(\\w+)@(\\w+)",
    "\\2 at \\1",
    true,
    true,
    "mail alice@example and bob@test",
    ["mail example at alice and test at bob", 2],
  ],
  ["(?P<key>\\w+)=(?P<val>\\d+)", "\\g<val>=\\g<key>", true, true, "a=1; bb=22; c=x", ["1=a; 22=bb; c=x", 2]],
  ["(?P<key>\\w+)=(?P<val>\\d+)", "$2=$1", true, true, "a=1; bb=22", ["1=a; 22=bb", 2]],
  ["(\\w+)", "[$&]", true, true, "one two", ["[one] [two]", 2]],
  ["(\\w+)", "[\\g<0>]", true, true, "one two", ["[one] [two]", 2]],
  ["(a)|(b)", "<\\1|\\2>", true, true, "abc", ["<a|><|b>c", 2]],
  ["(.)\\1", "<double>", true, true, "aabcc", ["<double>b<double>", 2]],
  ["(\\w)(\\w)", "\\2\\1", true, true, "abcd", ["badc", 2]],
  [
    "(?<y>\\d+)",
    "<\\g<y>>",
    true,
    true,
    "year 2024",
    { error: "Regex invalide : unknown extension ?<y at position 1" },
  ],
  ["x", "$$", true, true, "axb", ["a$b", 1]],
  ["x", "\\n", true, true, "axb", ["a\nb", 1]],
  ["x", "\\t\\\\", true, true, "axb", ["a\t\\b", 1]],
  ["x", "\\0", true, true, "axb", ["a\u0000b", 1]],
  ["x", "\\a", true, true, "axb", ["a\u0007b", 1]],
  ["x", "\\$", true, true, "axb", ["a\\$b", 1]],
  ["(x)", "\\101", true, true, "axb", ["aAb", 1]],
  [
    "x",
    "\\g<1>",
    true,
    true,
    "axb",
    { error: "Remplacement invalide : invalid group reference 1 at position 3" },
  ],
  ["(x)", "\\g<name>", true, true, "axb", { error: "Remplacement invalide : unknown group name 'name'" }],
  [
    "x",
    "end\\",
    true,
    true,
    "axb",
    { error: "Remplacement invalide : bad escape (end of pattern) at position 3" },
  ],
  ["x", "\\q", true, true, "axb", { error: "Remplacement invalide : bad escape \\q at position 0" }],
];

const ANCHORS_AND_CLASSES: readonly Row[] = [
  ["^\\s+", "", true, true, "    indented", ["indented", 1]],
  ["\\s+$", "", true, true, "trailing   ", ["trailing", 1]],
  ["\\s+", " ", true, true, "a \t b\u00A0c", ["a b c", 2]],
  ["^", "> ", true, true, "quoted", ["> quoted", 1]],
  ["$", ";", true, true, "line", ["line;", 1]],
  ["\\Afoo", "FOO", true, true, "foo foo", ["FOO foo", 1]],
  ["bar\\Z", "BAR", true, true, "bar bar", ["bar BAR", 1]],
  ["\\d+", "#", true, true, "a1 b22 c\u0663\u0664", ["a# b# c#", 3]],
  ["\\bvu\\b", "VU", true, true, "vu déjà vu vue", ["VU déjà VU vue", 2]],
  ["\\w+", "W", true, true, "Café 日本語 x_1", ["W W W", 3]],
  ["[^\\W\\d]+", "L", true, true, "abc123déf", ["L123L", 2]],
  ["\\W+", "-", true, true, "a, b; c", ["a-b-c", 2]],
  ["(?i)hello", "bye", true, true, "Hello HELLO", ["bye bye", 2]],
  ["hello", "bye", true, false, "Hello HELLO", ["bye bye", 2]],
  ["[a-z]+", "w", true, false, "ABC def \u212A", ["w w w", 3]],
  ["(?<=\\$)\\d+", "N", true, true, "$12 and 34", ["$N and 34", 1]],
  ["\\d+(?= EUR)", "N", true, true, "5 EUR 6 USD", ["N EUR 6 USD", 1]],
  ["a{2,}", "A", true, true, "a aa aaa", ["a A A", 2]],
  ["a{,2}", "-", true, true, "aaa", ["---", 3]],
  [".", "*", true, true, "a😀b", ["***", 3]],
  ["\\B", ".", true, true, "x😀y 😀", ["x😀y .😀.", 2]],
  ["\\s+", "_", true, true, "\uFEFFa b", ["\uFEFFa_b", 1]],
  ["😀", ":)", true, true, "a😀b", ["a:)b", 1]],
  ["é", "e", true, false, "é É e", ["e e e", 2]],
];

const EMPTY_MATCHES: readonly Row[] = [
  ["x*", "-", true, true, "axb", ["-a--b-", 4]],
  ["|a", "-", true, true, "ab", ["---b-", 4]],
  ["a*?", "-", true, true, "ab", ["---b-", 4]],
  ["", "-", true, true, "ab", ["-a-b-", 3]],
];

const PYTHON_ONLY: readonly Row[] = [
  ["(?x) a b # comment", "AB", true, true, "ab a b", ["AB a b", 1]],
  ["(?a)\\w+", "W", true, true, "café", ["Wé", 1]],
  ["(?>ab|a)c", "X", true, true, "abc ac", ["X X", 2]],
  ["a++", "X", true, true, "aaa", ["X", 1]],
  [
    "(a)?(?(1)b|c)",
    "X",
    true,
    true,
    "ab c",
    { error: "Regex invalide : motif sans équivalent JavaScript (conditionnelle, \\N{\u2026})" },
  ],
  [
    "\\N{EM DASH}",
    "-",
    true,
    true,
    "a\u2014b",
    { error: "Regex invalide : motif sans équivalent JavaScript (conditionnelle, \\N{\u2026})" },
  ],
  ["a(?#note)b", "X", true, true, "ab", ["X", 1]],
  [
    "a(?i)b",
    "X",
    true,
    true,
    "ab",
    { error: "Regex invalide : global flags not at the start of the expression at position 1" },
  ],
];

const INVALID: readonly Row[] = [
  ["(", "x", true, true, "a", { error: "Regex invalide : missing ), unterminated subpattern at position 0" }],
  ["[a-", "x", true, true, "a", { error: "Regex invalide : unterminated character set at position 0" }],
  [
    "a{2,1}",
    "x",
    true,
    true,
    "a",
    { error: "Regex invalide : min repeat greater than max repeat at position 2" },
  ],
  ["*a", "x", true, true, "a", { error: "Regex invalide : nothing to repeat at position 0" }],
  [
    "(?P<1a>x)",
    "x",
    true,
    true,
    "x",
    { error: "Regex invalide : bad character in group name '1a' at position 4" },
  ],
  ["\\p{L}+", "L", true, true, "abc", { error: "Regex invalide : bad escape \\p at position 0" }],
];

/** Accepted by the engine: the route's guard and the calculation thread's deadline are what stop them. */
const CATASTROPHIC: readonly Row[] = [
  ["(a+)+$", "x", true, true, "aaa", ["x", 1]],
  ["(a|a)*$", "x", true, true, "aaa", ["xx", 2]],
];

function outcome([query, replacement, regex, caseSensitive, text]: Row): Outcome {
  const r = preparerRemplaceur({ query, replacement, regex, caseSensitive });
  if ("erreur" in r) return { error: r.erreur };
  const [replaced, count] = remplacerDansTexte(text, r);
  return [replaced, count];
}

describe("replacement engine: what a person types, line by line", () => {
  it.each(
    [
      ...PLAIN_WORDS,
      ...GROUPS_AND_TEMPLATES,
      ...ANCHORS_AND_CLASSES,
      ...EMPTY_MATCHES,
      ...PYTHON_ONLY,
      ...INVALID,
      ...CATASTROPHIC,
    ].map((r) => [JSON.stringify(r.slice(0, 4)), r] as const),
  )("%s", (_title, row) => {
    expect(outcome(row)).toEqual(row[5]);
  });
});

describe.skipIf(!PYTHON)("POST /api/sandbox/replace preview (sandbox agent without container)", () => {
  let tmp = "";
  let cleanUp: () => void = () => undefined;
  let bac: BacTest;
  let agent: AgentClient;
  let h: HoteTest;

  async function preview(query: string, replacement: string): Promise<{ status: number; body: unknown }> {
    const r = await h.app.inject({
      method: "POST",
      url: "/api/sandbox/replace",
      headers: { ...entetes(), "content-type": "application/json" },
      payload: JSON.stringify({ query, replacement, regex: true, case_sensitive: true, dry_run: true }),
    });
    return { status: r.statusCode, body: r.json() };
  }

  beforeAll(async () => {
    [tmp, cleanUp] = dossierTemporaire("elpis-replace-characterization-");
    bac = new BacTest(tmp, "hugo");
    await bac.startAgent(false);
    agent = new AgentClient(bac);
    writeFileSync(path.join(bac.sandboxPath, "a.txt"), "aaa\nabc ac\nyear 2024\n");
  }, 60_000);

  afterAll(async () => {
    await arreterFilsCalcul();
    await bac?.arreter();
    cleanUp();
  });

  beforeEach(async () => {
    h = await hoteTest(configTest(), {
      bacFichiers: { racine: async () => bac.sandboxPath, agent: async () => agent },
    });
  });

  afterEach(async () => {
    await h.fermer();
  });

  it("an empty pattern is refused before anything runs", async () => {
    expect(await preview("", "x")).toEqual({ status: 400, body: { detail: "Query vide" } });
  });

  it("a nested quantifier is previewed like any pattern", async () => {
    expect(await preview("(a+)+$", "x")).toEqual({
      status: 200,
      body: {
        files: [{ path: "a.txt", count: 1, samples: [{ line: 1, before: "aaa", after: "x" }] }],
        total: 1,
        truncated: false,
        skipped: [],
      },
    });
  });

  it("a JavaScript-only named group is refused by the engine", async () => {
    expect(await preview("(?<y>\\d+)", "<\\g<y>>")).toEqual({
      status: 400,
      body: { detail: "Regex invalide : unknown extension ?<y at position 1" },
    });
  });

  it("an atomic group is previewed", async () => {
    expect(await preview("(?>ab|a)c", "X")).toEqual({
      status: 200,
      body: {
        files: [{ path: "a.txt", count: 2, samples: [{ line: 2, before: "abc ac", after: "X X" }] }],
        total: 2,
        truncated: false,
        skipped: [],
      },
    });
  });
});
