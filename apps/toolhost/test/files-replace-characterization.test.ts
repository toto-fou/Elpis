// SPDX-License-Identifier: MIT
/** apps/toolhost/test/files-replace-characterization.test.ts — the file browser's search and replace as a person types it: patterns, templates, case, refusals and guards, through the replacement engine and the replace route. */
import { writeFileSync } from "node:fs";
import path from "node:path";

import { AgentClient } from "../src/files";
import { BacTest, PYTHON } from "./files/aides";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { arreterFilsCalcul } from "../src/files/calcul-execution";
import { preparerRemplaceur, refusalMessage, remplacerDansTexte } from "../src/files/remplacement";
import { verifierRegexSure } from "../src/mcp/fs/edition";
import { PatternError } from "../src/mcp/fs/pattern";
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
  ["i", "I", false, false, "ici \u0130stanbul \u0131l\u0131k", ["IcI \u0130stanbul \u0131l\u0131k", 2]],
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
  ["(?<y>\\d+)", "<\\g<y>>", true, true, "year 2024", ["year <2024>", 1]],
  ["x", "$$", true, true, "axb", ["a$b", 1]],
  ["x", "\\n", true, true, "axb", ["a\nb", 1]],
  ["x", "\\t\\\\", true, true, "axb", ["a\t\\b", 1]],
  [
    "x",
    "\\0",
    true,
    true,
    "axb",
    {
      error: "Invalid replacement: \\0 is not supported at position 0; use \\g<0> for the whole match",
    },
  ],
  [
    "x",
    "\\a",
    true,
    true,
    "axb",
    {
      error: "Invalid replacement: bad escape \\a at position 0",
    },
  ],
  [
    "x",
    "\\$",
    true,
    true,
    "axb",
    {
      error: "Invalid replacement: bad escape \\$ at position 0",
    },
  ],
  [
    "(x)",
    "\\101",
    true,
    true,
    "axb",
    { error: "Invalid replacement: invalid group reference 10 at position 1" },
  ],
  [
    "x",
    "\\g<1>",
    true,
    true,
    "axb",
    { error: "Invalid replacement: invalid group reference 1 at position 3" },
  ],
  ["(x)", "\\g<name>", true, true, "axb", { error: "Invalid replacement: unknown group name 'name'" }],
  [
    "x",
    "end\\",
    true,
    true,
    "axb",
    { error: "Invalid replacement: bad escape (end of pattern) at position 3" },
  ],
  [
    "x",
    "\\q",
    true,
    true,
    "axb",
    {
      error: "Invalid replacement: bad escape \\q at position 0",
    },
  ],
  ["(x)", "\\g", true, true, "axb", { error: "Invalid replacement: missing < at position 2" }],
];

const ANCHORS_AND_CLASSES: readonly Row[] = [
  ["^\\s+", "", true, true, "    indented", ["indented", 1]],
  ["\\s+$", "", true, true, "trailing   ", ["trailing", 1]],
  ["\\s+", " ", true, true, "a \t b\u00A0c", ["a b c", 2]],
  ["^", "> ", true, true, "quoted", ["> quoted", 1]],
  ["$", ";", true, true, "line", ["line;", 1]],
  ["\\Afoo", "FOO", true, true, "foo foo", ["FOO foo", 1]],
  ["bar\\Z", "BAR", true, true, "bar bar", ["bar BAR", 1]],
  ["\\d+", "#", true, true, "a1 b22 c\u0663\u0664", ["a# b# c\u0663\u0664", 2]],
  ["\\bvu\\b", "VU", true, true, "vu déjà vu vue", ["VU déjà VU vue", 2]],
  ["\\w+", "W", true, true, "Café 日本語 x_1", ["W W W", 3]],
  [
    "[^\\W\\d]+",
    "L",
    true,
    true,
    "abc123déf",
    {
      error:
        'Invalid pattern: unsupported construct: \\W inside a character class "\\W" at position 2. This tool takes a JavaScript regular expression; write [^\\p{L}\\p{N}_] outside the class.',
    },
  ],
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
  ["\\s+", "_", true, true, "\uFEFFa b", ["_a_b", 2]],
  ["😀", ":)", true, true, "a😀b", ["a:)b", 1]],
  ["é", "e", true, false, "é É e", ["e e e", 2]],
];

const EMPTY_MATCHES: readonly Row[] = [
  ["x*", "-", true, true, "axb", ["-a--b-", 4]],
  ["|a", "-", true, true, "ab", ["-a-b-", 3]],
  ["a*?", "-", true, true, "ab", ["-a-b-", 3]],
  ["", "-", true, true, "ab", ["-a-b-", 3]],
];

const PYTHON_ONLY: readonly Row[] = [
  [
    "(?x) a b # comment",
    "AB",
    true,
    true,
    "ab a b",
    {
      error:
        'Invalid pattern: unsupported construct: inline flag "(?x)" at position 0. This tool takes a JavaScript regular expression; write the pattern without verbose mode.',
    },
  ],
  [
    "(?a)\\w+",
    "W",
    true,
    true,
    "café",
    {
      error:
        'Invalid pattern: unsupported construct: inline flag "(?a)" at position 0. This tool takes a JavaScript regular expression; only the inline flags i, m and s are accepted.',
    },
  ],
  [
    "(?>ab|a)c",
    "X",
    true,
    true,
    "abc ac",
    {
      error:
        'Invalid pattern: unsupported construct: atomic group "(?>" at position 0. This tool takes a JavaScript regular expression; use a lookahead with a backreference or a simpler pattern.',
    },
  ],
  [
    "a++",
    "X",
    true,
    true,
    "aaa",
    {
      error:
        'Invalid pattern: unsupported construct: possessive quantifier "++" at position 1. This tool takes a JavaScript regular expression; use a plain quantifier.',
    },
  ],
  [
    "(a)?(?(1)b|c)",
    "X",
    true,
    true,
    "ab c",
    {
      error:
        'Invalid pattern: unsupported construct: conditional group "(?(" at position 4. This tool takes a JavaScript regular expression; split it into two alternatives.',
    },
  ],
  [
    "\\N{EM DASH}",
    "-",
    true,
    true,
    "a\u2014b",
    {
      error:
        'Invalid pattern: unsupported construct: named character escape "\\N{…}" at position 0. This tool takes a JavaScript regular expression; write the character itself or a \\u{…} escape.',
    },
  ],
  [
    "a(?#note)b",
    "X",
    true,
    true,
    "ab",
    {
      error:
        'Invalid pattern: unsupported construct: comment group "(?#" at position 1. This tool takes a JavaScript regular expression; remove the comment.',
    },
  ],
  [
    "a(?i)b",
    "X",
    true,
    true,
    "ab",
    {
      error:
        'Invalid pattern: unsupported construct: inline flags "(?i)" at position 1. This tool takes a JavaScript regular expression; they are only accepted at the very start of the pattern, or scoped as (?i:…).',
    },
  ],
  [
    "(?P>x)",
    "X",
    true,
    true,
    "x",
    {
      error:
        'Invalid pattern: unsupported construct: group syntax "(?P>" at position 0. This tool takes a JavaScript regular expression; use (?<name>…) for a named group.',
    },
  ],
];

const INVALID: readonly Row[] = [
  ["(", "x", true, true, "a", { error: "Invalid pattern: Invalid regular expression: Unterminated group" }],
  [
    "[a-",
    "x",
    true,
    true,
    "a",
    { error: "Invalid pattern: Invalid regular expression: Unterminated character class" },
  ],
  [
    "a{2,1}",
    "x",
    true,
    true,
    "a",
    { error: "Invalid pattern: Invalid regular expression: numbers out of order in {} quantifier" },
  ],
  ["*a", "x", true, true, "a", { error: "Invalid pattern: Invalid regular expression: Nothing to repeat" }],
  [
    "(?P<1a>x)",
    "x",
    true,
    true,
    "x",
    { error: "Invalid pattern: Invalid regular expression: Invalid capture group name" },
  ],
  ["\\p{L}+", "L", true, true, "abc", ["L", 1]],
  [")", "x", true, true, "a", { error: "Invalid pattern: Invalid regular expression: Unmatched ')'" }],
  [
    "\\p{Foo}",
    "x",
    true,
    true,
    "a",
    { error: "Invalid pattern: Invalid regular expression: Invalid property name" },
  ],
  [
    "(?ii:a)",
    "x",
    true,
    true,
    "a",
    { error: "Invalid pattern: Invalid regular expression: Repeated flag in flag group" },
  ],
];

/** Accepted by the engine: the replace route's guard refuses the first, the calculation thread's deadline stops a long run of the second. */
const CATASTROPHIC: readonly Row[] = [
  ["(a+)+$", "x", true, true, "aaa", ["x", 1]],
  ["(a|a)*$", "x", true, true, "aaa", ["xx", 2]],
];

/** The guard's refusal as the file browser words it. */
function guardRefusal(query: string): string {
  try {
    verifierRegexSure(query);
  } catch (e) {
    if (e instanceof PatternError) return refusalMessage(e);
    throw e;
  }
  throw new Error(`guard accepted: ${query.length} characters`);
}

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

describe("guard wording", () => {
  it("a pattern over the guard's length is refused", () => {
    expect(guardRefusal("a".repeat(2001))).toBe(
      "Invalid pattern: pattern too long (>2000 chars) — denial-of-service risk",
    );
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
    writeFileSync(path.join(bac.sandboxPath, "bom.txt"), "\uFEFFtitle\n");
  }, 60_000);

  afterAll(async () => {
    await arreterFilsCalcul();
    await bac?.arreter();
    cleanUp();
  });

  beforeEach(async () => {
    h = await hoteTest(configTest(), {
      filesSandbox: { racine: async () => bac.sandboxPath, agent: async () => agent },
    });
  });

  afterEach(async () => {
    await h.fermer();
  });

  it("an empty pattern is refused before anything runs", async () => {
    expect(await preview("", "x")).toEqual({ status: 400, body: { detail: "Empty query" } });
  });

  it("a nested quantifier is refused before it runs, as the model's tools refuse it", async () => {
    expect(await preview("(a+)+$", "x")).toEqual({
      status: 400,
      body: {
        detail: "Invalid pattern: pattern at risk of catastrophic backtracking (nested quantifier)",
      },
    });
  });

  it("a JavaScript-only named group previews: the thread reads every listed file", async () => {
    expect(await preview("(?<y>\\d+)", "<\\g<y>>")).toEqual({
      status: 200,
      body: {
        files: [
          { path: "a.txt", count: 1, samples: [{ line: 3, before: "year 2024", after: "year <2024>" }] },
        ],
        total: 1,
        truncated: false,
        skipped: [],
      },
    });
  });

  it("a Unicode property previews, in whatever order the agent lists the files", async () => {
    expect(await preview("\\p{L}+", "L")).toEqual({
      status: 200,
      body: {
        files: expect.arrayContaining([
          {
            path: "a.txt",
            count: 4,
            samples: [
              { line: 1, before: "aaa", after: "L" },
              { line: 2, before: "abc ac", after: "L L" },
              { line: 3, before: "year 2024", after: "L 2024" },
            ],
          },
          { path: "bom.txt", count: 1, samples: [{ line: 1, before: "\uFEFFtitle", after: "\uFEFFL" }] },
        ]),
        total: 5,
        truncated: false,
        skipped: [],
      },
    });
  });

  it("a file whose only match is a byte order mark is in the preview", async () => {
    expect(await preview("^\\s", "_")).toEqual({
      status: 200,
      body: {
        files: [
          { path: "bom.txt", count: 1, samples: [{ line: 1, before: "\uFEFFtitle", after: "_title" }] },
        ],
        total: 1,
        truncated: false,
        skipped: [],
      },
    });
  });

  it("an atomic group is refused by name", async () => {
    expect(await preview("(?>ab|a)c", "X")).toEqual({
      status: 400,
      body: {
        detail:
          'Invalid pattern: unsupported construct: atomic group "(?>" at position 0. This tool takes a JavaScript regular expression; use a lookahead with a backreference or a simpler pattern.',
      },
    });
  });
});
