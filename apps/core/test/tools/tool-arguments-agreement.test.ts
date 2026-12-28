// SPDX-License-Identifier: MIT
/** apps/core/test/tools/tool-arguments-agreement.test.ts — the argument schema of every memory, skill, chart and todo tool agrees with the JSON Schema published to the model, except the arguments that a tool reads more widely on purpose. */
import "../moteur-environnement";

import type { Dict } from "@elpis/common";
import type { ToolDefinition } from "@elpis/mcp-tools";
import { argumentsDisagreements, lireGolden } from "@elpis/mcp-tools/test";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import { afterAll, describe, expect, it } from "vitest";

import { outilsMemoire } from "../../src/memory/mcp";
import { outilsChart } from "../../src/tools/mcp/famille-chart";
import { outilsSkill } from "../../src/tools/mcp/famille-skill";
import { outilsTodo } from "../../src/tools/todo/mcp";

const database = ouvrirBaseDeTest("sqlite");
afterAll(() => database.fermer());

const FAMILIES: readonly (readonly [string, readonly ToolDefinition[], number])[] = [
  ["memory", outilsMemoire({ base: database.base, comptes: { idUtilisateur: async () => 1 } }), 2],
  ["skill", outilsSkill(), 4],
  [
    "todo",
    outilsTodo({ idUtilisateur: async () => 1, lireTodos: async () => [], ecrireTodos: async () => true }),
    1,
  ],
  ["chart", outilsChart(), 30],
];

/** The chart engine reads `data` and every option itself, so those arguments take any value; only `title` and the three flags are read by the family. */
const CHART_READ_BY_FAMILY = new Set(["title", "horizontal", "show_values", "trend"]);

/** Disagreements declared on purpose, each with its reason: a wider reading than the published schema. */
function isExpected(tool: string, disagreement: string): boolean {
  if (!disagreement.endsWith("accepted, not published")) return false;
  const argument = disagreement.slice(0, disagreement.indexOf(":"));
  // A todo item may be given as plain text standing for its content.
  if (tool === "todowrite") return argument === "todos" && disagreement.includes("__probe__");
  return tool.startsWith("chart_") && !CHART_READ_BY_FAMILY.has(argument);
}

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
        expect(
          found.filter((d) => !isExpected(tool.nom, d)),
          tool.nom,
        ).toEqual([]);
      }
    });
});
