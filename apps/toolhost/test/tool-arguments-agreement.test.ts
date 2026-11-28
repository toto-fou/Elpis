// SPDX-License-Identifier: MIT
/** apps/toolhost/test/tool-arguments-agreement.test.ts — the argument schema of every tool of the host (fs, shell, git, browser, office, skill_run) agrees with the JSON Schema published to the model. */
import type { Dict } from "@elpis/common";
import type { ToolDefinition } from "@elpis/mcp-tools";
import { parseToolArguments } from "@elpis/mcp-tools";
import { argumentsDisagreements } from "@elpis/mcp-tools/test";
import { describe, expect, it } from "vitest";

import { familleBrowser } from "../src/mcp/browser";
import { outilsFs } from "../src/mcp/fs/famille";
import { outilsGit } from "../src/mcp/git/famille";
import { familleOffice } from "../src/mcp/office/famille";
import { familleShell } from "../src/mcp/shell/outil";
import { ClientRappel } from "../src/rappel";
import { familleSkillRun } from "../src/mcp/skill-run/outil";
import { skillRunScriptArgumentsSchema } from "../src/mcp/skill-run/skill-run-arguments-schema";
import { configTest, journalMuet } from "./aides";

const rappel = new ClientRappel({ appUrl: "", jeton: "", journal: journalMuet });
const FAMILIES: readonly (readonly [string, readonly ToolDefinition[], number])[] = [
  ["fs", outilsFs(), 6],
  ["shell", familleShell({}).outils, 2],
  ["git", outilsGit(null), 10],
  ["browser", familleBrowser({ journal: journalMuet }).outils, 15],
  ["office", familleOffice({ tc: configTest(), rappel, journal: journalMuet }).outils, 7],
  ["skill_run", familleSkillRun({}).outils, 1],
];

/** Every Office argument is read by the Python worker (contract K14), so the schema takes any value and the worker refuses the wrong ones: the only disagreement allowed is "accepted, not published". */
const WIDE_BY_DESIGN = new Set([
  "docx_create",
  "docx_read",
  "docx_edit",
  "pptx_create",
  "pptx_read",
  "pptx_edit",
  "office_export",
]);

describe("argument schemas agree with the published tool definitions", () => {
  for (const [family, tools, count] of FAMILIES)
    it(`${family}: ${count} tools, every one typed and in agreement`, () => {
      expect(tools).toHaveLength(count);
      for (const tool of tools) {
        expect("arguments" in tool, tool.nom).toBe(true);
        if (!("arguments" in tool)) continue;
        const found = argumentsDisagreements((tool.definition as Dict)["inputSchema"], tool.arguments);
        const unexpected = found.filter(
          (d) => !(WIDE_BY_DESIGN.has(tool.nom) && d.endsWith("accepted, not published")),
        );
        expect(unexpected, tool.nom).toEqual([]);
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
