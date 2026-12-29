// SPDX-License-Identifier: MIT
/** apps/toolhost/test/tool-arguments-agreement.test.ts — the argument schema of every tool of the host (fs, shell, git, browser, office, skill_run) agrees with the JSON Schema published to the model. */
import type { Dict } from "@elpis/common";
import type { ToolDefinition } from "@elpis/mcp-tools";
import { parseToolArguments } from "@elpis/mcp-tools";
import { argumentsDisagreements, lireGolden } from "@elpis/mcp-tools/test";
import { describe, expect, it } from "vitest";

import { browserFamily } from "../src/mcp/browser";
import { outilsFs } from "../src/mcp/fs/famille";
import { gitTools } from "../src/mcp/git/family";
import { officeFamily } from "../src/mcp/office/family";
import { familleShell } from "../src/mcp/shell/outil";
import { CallbackClient } from "../src/callback";
import { familleSkillRun } from "../src/mcp/skill-run/outil";
import { skillRunScriptArgumentsSchema } from "../src/mcp/skill-run/skill-run-arguments-schema";
import { configTest, journalMuet } from "./aides";

const rappel = new CallbackClient({ appUrl: "", jeton: "", journal: journalMuet });
const FAMILIES: readonly (readonly [string, readonly ToolDefinition[], number])[] = [
  ["fs", outilsFs(), 6],
  ["shell", familleShell({}).outils, 2],
  ["git", gitTools(null), 10],
  ["browser", browserFamily({ journal: journalMuet }).outils, 15],
  ["office", officeFamily({ tc: configTest(), rappel, journal: journalMuet }).outils, 11],
  ["skill_run", familleSkillRun({}).outils, 1],
];

/** edit_file reads `action` and `position` in any case, surrounding white space ignored: the published enums list neither form. */
const FOLDED_ENUMS: Readonly<Record<string, readonly string[]>> = {
  action: [
    "str_replace",
    "str_replace_ctx",
    "regex",
    "insert",
    "delete",
    "replace",
    "anchor",
    "indent",
    "multi",
  ],
  position: ["before", "after"],
};
const FOLDED = new Set(
  Object.entries(FOLDED_ENUMS).flatMap(([k, values]) =>
    values.flatMap((v) =>
      [` ${v}`, v.toUpperCase()].map((f) => `${k}: ${JSON.stringify(f)} accepted, not published`),
    ),
  ),
);

describe("what the model reads", () => {
  it.each(FAMILIES)("%s: the published definitions are the frozen ones, to the byte", (family, tools) => {
    expect(tools.map((tool) => JSON.stringify(tool.definition))).toEqual(
      lireGolden(family).outils.map((frozen) => JSON.stringify(frozen)),
    );
  });
});

describe("argument schemas agree with the published tool definitions", () => {
  for (const [family, tools, count] of FAMILIES)
    it(`${family}: ${count} tools, every one typed and in agreement`, () => {
      expect(tools).toHaveLength(count);
      for (const tool of tools) {
        expect("arguments" in tool, tool.nom).toBe(true);
        if (!("arguments" in tool)) continue;
        const found = argumentsDisagreements((tool.definition as Dict)["inputSchema"], tool.arguments);
        const unexpected = found.filter(
          (d) =>
            // The Office engine reads the values of its arguments itself: any one reaches it.
            !(family === "office" && d.endsWith("accepted, not published")) &&
            !(tool.nom === "edit_file" && FOLDED.has(d)),
        );
        expect(unexpected, tool.nom).toEqual([]);
        if (tool.nom === "edit_file") expect(new Set(found)).toEqual(FOLDED);
      }
    });
});

describe("narrower than the published schema, on purpose", () => {
  it("skill_run: `args` items and `env` values are text or a finite number, which the published schema does not say", () => {
    const base = { name: "n", script: "s" };
    for (const extra of [{ args: ["a", 1] }, { env: { A: "1", B: 2 } }])
      expect(
        parseToolArguments("skill_run_script", skillRunScriptArgumentsSchema, { ...base, ...extra }).ok,
      ).toBe(true);
    for (const extra of [{ args: [true] }, { args: [null] }, { env: { A: [1] } }, { env: { A: {} } }])
      expect(
        parseToolArguments("skill_run_script", skillRunScriptArgumentsSchema, { ...base, ...extra }).ok,
      ).toBe(false);
  });
});
