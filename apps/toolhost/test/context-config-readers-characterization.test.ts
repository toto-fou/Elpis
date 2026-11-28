// SPDX-License-Identifier: MIT
/** apps/toolhost/test/context-config-readers-characterization.test.ts — how the tool host reads context_config.json: the tools a file switches off, the error labels it gives, and the shell's spill-over floor, form by form. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { readJsonFile } from "@elpis/config";
import { brancherSurchargesErreurs, err } from "@elpis/mcp-tools";
import type { ToolDefinition } from "@elpis/mcp-tools";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

import { creerServeurNatif } from "../src/mcp/natives";
import { emitCapMinTokens, oublierPlancherDebord, plancherDebord } from "../src/mcp/shell/budget";
import { ClientRappel } from "../src/rappel";
import { configTest, journalMuet } from "./aides";

const DIR = mkdtempSync(path.join(tmpdir(), "toolhost-context-config-"));
afterAll(() => rmSync(DIR, { recursive: true, force: true }));
afterEach(() => {
  vi.unstubAllEnvs();
  brancherSurchargesErreurs(null);
  oublierPlancherDebord();
});

/** The tool names the matrix switches; each one is a tool the host serves. */
const NAMES = ["x", "read_file", "_name", "_note"];
const TOOLS: ToolDefinition[] = NAMES.map((nom) => ({
  nom,
  famille: "todo",
  definition: { name: nom, description: nom, inputSchema: { type: "object", properties: {} } },
  signature: {},
  traiter: () => ({ ok: true }),
}));
const rappel = new ClientRappel({ appUrl: "http://127.0.0.1:1", jeton: "t", journal: journalMuet });

let fileNo = 0;

function attempt(f: () => unknown): unknown {
  try {
    return f();
  } catch (e) {
    return `throw:${(e as { type?: string }).type ?? (e instanceof Error ? e.name : "?")}`;
  }
}

/** What the tool host reads from a file holding `text`: the tools it switches off, the label of error `boom`, the floor in tokens and in characters. */
function hostReads(text: string): unknown {
  fileNo += 1;
  const file = path.join(DIR, `c${fileNo}.json`);
  writeFileSync(file, text);
  vi.stubEnv("APP_CONTEXT_CONFIG", file);
  oublierPlancherDebord();
  const switchedOff = attempt(() => {
    const { serveur } = creerServeurNatif(
      {
        tc: configTest(),
        fabriques: { todo: () => ({ famille: "todo", outils: TOOLS }) },
        rappel,
        journal: journalMuet,
      },
      ["todo"],
    );
    const requete = {} as Parameters<typeof serveur.appelable>[1];
    return NAMES.filter((n) => !serveur.appelable(n, requete));
  });
  const label = attempt(() => {
    const e = err("boom", "original", { fix: "original fix" });
    return [e["message"], e["fix"]];
  });
  return [
    switchedOff,
    label,
    attempt(() => emitCapMinTokens(readJsonFile(file))),
    attempt(() => plancherDebord()),
  ];
}

const show = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) => (typeof x === "number" && !Number.isFinite(x) ? String(x) : x));

type Groups = [string[], string][];

function table(forms: readonly [string, string][], template: string): Groups {
  const out: Groups = [];
  for (const [label, form] of forms) {
    const outcome = show(hostReads(template.replaceAll("$F", form)));
    const g = out.find(([, o]) => o === outcome);
    if (g) g[0].push(label);
    else out.push([[label], outcome]);
  }
  return out;
}

function pin(name: string, actual: unknown, expected: unknown): void {
  expect(actual, name).toStrictEqual(expected);
}

const SWITCH_FORMS: readonly [string, string][] = [
  ["false", "false"],
  ["0", "0"],
  ["null", "null"],
  ['"false"', '"false"'],
  ['""', '""'],
  ['"off"', '"off"'],
  ['"x"', '"x"'],
  ["true", "true"],
  ["1", "1"],
  ['"oui"', '"oui"'],
];

const ENTRY_FORMS: readonly [string, string][] = [
  ["{}", "{}"],
  ["true", "true"],
  ["false", "false"],
  ['"false"', '"false"'],
  ["0", "0"],
  ["null", "null"],
  ['""', '""'],
  ['"x"', '"x"'],
  ["[]", "[]"],
];

const SECTION_FORMS: readonly [string, string][] = [
  ['"x"', '"x"'],
  ["[]", "[]"],
  ["5", "5"],
  ["true", "true"],
  ["null", "null"],
  ['""', '""'],
];

const CAP_FORMS: readonly [string, string][] = [
  ["100", "100"],
  ["99.9", "99.9"],
  ['"100"', '"100"'],
  ["true", "true"],
  ['"1_000"', '"1_000"'],
  ['"\\u0661\\u0662"', '"\\u0661\\u0662"'],
  ["1e20", "1e20"],
  ["Infinity", "Infinity"],
  ["NaN", "NaN"],
  ['"x"', '"x"'],
  ["-5", "-5"],
  ["null", "null"],
];

const LABEL_FORMS: readonly [string, string][] = [
  ['{"message": "M", "fix": "F"}', '{"message": "M", "fix": "F"}'],
  ['{"message": 7, "fix": true}', '{"message": 7, "fix": true}'],
  ['{"message": ""}', '{"message": ""}'],
  ['"x"', '"x"'],
  ["null", "null"],
];

describe("tool host readers of context_config.json", () => {
  it("a tool's switch", () =>
    pin(
      "switch",
      table(SWITCH_FORMS, '{"tools": {"x": {"enabled": $F}, "read_file": {"enabled": true}}}'),
      EXPECTED["switch"],
    ));
  it("a tool's entry", () => pin("entry", table(ENTRY_FORMS, '{"tools": {"x": $F}}'), EXPECTED["entry"]));
  it("names starting with an underscore", () =>
    pin(
      "underscore",
      table(
        [
          ["object entry", '{"_name": {"enabled": false}, "_note": "a comment"}'],
          ["boolean entry", '{"_name": false, "_note": false}'],
        ],
        '{"tools": $F}',
      ),
      EXPECTED["underscore"],
    ));
  it("the tools section", () => pin("tools", table(SECTION_FORMS, '{"tools": $F}'), EXPECTED["tools"]));
  it("the shell's spill-over floor", () =>
    pin("cap", table(CAP_FORMS, '{"budgets": {"emit_cap_min_tokens": $F}}'), EXPECTED["cap"]));
  it("an error label", () => pin("label", table(LABEL_FORMS, '{"errors": {"boom": $F}}'), EXPECTED["label"]));
  it("the errors section", () => pin("errors", table(SECTION_FORMS, '{"errors": $F}'), EXPECTED["errors"]));
});

const EXPECTED: Record<string, unknown> = {
  switch: [
    [["false"], '[["x"],["original","original fix"],2400,7920]'],
    [
      ["0", "null", '"false"', '""', '"off"', '"x"', "true", "1", '"oui"'],
      '[[],["original","original fix"],2400,7920]',
    ],
  ],
  entry: [
    [
      ["{}", "true", "false", '"false"', "0", "null", '""', '"x"', "[]"],
      '[[],["original","original fix"],2400,7920]',
    ],
  ],
  underscore: [
    [["object entry"], '[["_name"],["original","original fix"],2400,7920]'],
    [["boolean entry"], '[[],["original","original fix"],2400,7920]'],
  ],
  tools: [
    [['"x"', "5", "true"], '["throw:AttributeError",["original","original fix"],2400,7920]'],
    [["[]", "null", '""'], '[[],["original","original fix"],2400,7920]'],
  ],
  cap: [
    [["100", '"100"'], '[[],["original","original fix"],100,330]'],
    [["99.9"], '[[],["original","original fix"],99,326]'],
    [["true"], '[[],["original","original fix"],1,3]'],
    [['"1_000"'], '[[],["original","original fix"],1000,3300]'],
    [['"\\u0661\\u0662"'], '[[],["original","original fix"],12,39]'],
    [["1e20"], '[[],["original","original fix"],100000000000000000000,330000000000000000000]'],
    [["Infinity"], '[[],["original","original fix"],"throw:OverflowError","throw:OverflowError"]'],
    [["NaN", '"x"', "null"], '[[],["original","original fix"],2400,7920]'],
    [["-5"], '[[],["original","original fix"],-5,0]'],
  ],
  label: [
    [['{"message": "M", "fix": "F"}'], '[[],["M","F"],2400,7920]'],
    [['{"message": 7, "fix": true}'], "[[],[7,true],2400,7920]"],
    [['{"message": ""}', '"x"', "null"], '[[],["original","original fix"],2400,7920]'],
  ],
  errors: [[['"x"', "[]", "5", "true", "null", '""'], '[[],["original","original fix"],2400,7920]']],
};
