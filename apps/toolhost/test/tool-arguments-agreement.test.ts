// SPDX-License-Identifier: MIT
/** apps/toolhost/test/tool-arguments-agreement.test.ts — the argument schema of every git, browser, office and skill_run tool agrees with the JSON Schema published to the model. */
import type { Dict } from "@elpis/common";
import type { ToolDefinition } from "@elpis/mcp-tools";
import { argumentsDisagreements } from "@elpis/mcp-tools/test";
import { describe, expect, it } from "vitest";

import { familleBrowser } from "../src/mcp/browser";
import { outilsGit } from "../src/mcp/git/famille";
import { familleOffice } from "../src/mcp/office/famille";
import { ClientRappel } from "../src/rappel";
import { familleSkillRun } from "../src/mcp/skill-run/outil";
import { configTest, journalMuet } from "./aides";

const rappel = new ClientRappel({ appUrl: "", jeton: "", journal: journalMuet });
const FAMILIES: readonly (readonly [string, readonly ToolDefinition[], number])[] = [
  ["git", outilsGit(null), 10],
  ["browser", familleBrowser({ journal: journalMuet }).outils, 15],
  ["office", familleOffice({ tc: configTest(), rappel, journal: journalMuet }).outils, 7],
  ["skill_run", familleSkillRun({}).outils, 1],
];

describe("argument schemas agree with the published tool definitions", () => {
  for (const [family, tools, count] of FAMILIES)
    it(`${family}: ${count} tools, every one typed and in agreement`, () => {
      expect(tools).toHaveLength(count);
      for (const tool of tools) {
        expect("arguments" in tool, tool.nom).toBe(true);
        if (!("arguments" in tool)) continue;
        expect(argumentsDisagreements((tool.definition as Dict)["inputSchema"], tool.arguments), tool.nom).toEqual(
          [],
        );
      }
    });
});
