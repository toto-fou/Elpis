// SPDX-License-Identifier: MIT
/** apps/core/test/tools/tool-arguments-agreement.test.ts — the argument schema of every memory, skill, chart and todo tool agrees with the JSON Schema published to the model, except the arguments that a tool reads more widely on purpose. */
import "../moteur-environnement";

import type { Dict } from "@elpis/common";
import type { ToolDefinition } from "@elpis/mcp-tools";
import { argumentsDisagreements } from "@elpis/mcp-tools/test";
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

/** Disagreements a tool declares on purpose, by tool then argument, with the reason. */
const EXPECTED: Readonly<Record<string, Readonly<Record<string, string>>>> = {};

describe("argument schemas agree with the published tool definitions", () => {
  for (const [family, tools, count] of FAMILIES)
    it(`${family}: ${count} tools, every one typed and in agreement`, () => {
      expect(tools).toHaveLength(count);
      for (const tool of tools) {
        expect("arguments" in tool, tool.nom).toBe(true);
        if (!("arguments" in tool)) continue;
        const found = argumentsDisagreements((tool.definition as Dict)["inputSchema"], tool.arguments);
        const allowed = Object.keys(EXPECTED[tool.nom] ?? {});
        expect(
          found.filter((d) => !allowed.some((a) => d.startsWith(`${a}:`))),
          tool.nom,
        ).toEqual([]);
      }
    });
});
