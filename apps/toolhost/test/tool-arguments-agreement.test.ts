// SPDX-License-Identifier: MIT
/** apps/toolhost/test/tool-arguments-agreement.test.ts — each tool of the host read by its own argument schema agrees with the JSON Schema its golden publishes to the model. */
import type { Dict } from "@elpis/common";
import { argumentsDisagreements } from "@elpis/mcp-tools/test";
import { describe, expect, it } from "vitest";

import { outilsFs } from "../src/mcp/fs/famille";
import { familleShell } from "../src/mcp/shell/outil";

const FAMILIES = [
  ["fs", outilsFs()],
  ["shell", familleShell({}).outils],
] as const;

describe("argument schemas agree with the published definitions", () => {
  for (const [family, tools] of FAMILIES)
    it(`${family}: every tool, every argument`, () => {
      const typed = tools.filter((t) => "arguments" in t);
      expect(typed.map((t) => t.nom)).toStrictEqual(tools.map((t) => t.nom));
      for (const t of typed)
        if ("arguments" in t)
          expect(
            argumentsDisagreements((t.definition as Dict)["inputSchema"], t.arguments),
            t.nom,
          ).toStrictEqual([]);
    });
});
