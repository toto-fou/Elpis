// SPDX-License-Identifier: MIT
/** packages/mcp-tools/test/familles-test.ts — where the frozen tools/list of each family is, and the todo and memory families served from it with their recorded signatures. */
import { readFileSync } from "node:fs";

import { py } from "@elpis/http/legacy";

import type { Signature } from "../src/arguments";
import { outilDuGolden } from "../src/goldens";
import type { Golden } from "../src/goldens";
import type { DefinitionOutil } from "../src/serveur";

/** The frozen tools/list of each family (relative to the repository root); office and desktop are still served from theirs. */
export const CHEMINS_GOLDENS: Readonly<Record<string, string>> = {
  todo: "packages/mcp-tools/test/goldens/todo.golden.json",
  memory: "packages/mcp-tools/test/goldens/memory.golden.json",
  skill: "packages/mcp-tools/test/goldens/skill.golden.json",
  chart: "packages/mcp-tools/test/goldens/chart.golden.json",
  fs: "packages/mcp-tools/test/goldens/fs.golden.json",
  git: "packages/mcp-tools/test/goldens/git.golden.json",
  shell: "packages/mcp-tools/test/goldens/shell.golden.json",
  office: "apps/toolhost/src/mcp/office/office.golden.json",
  browser: "packages/mcp-tools/test/goldens/browser.golden.json",
  skill_run: "packages/mcp-tools/test/goldens/skill-run.golden.json",
  desktop: "apps/toolhost/src/mcp/desktop/desktop.golden.json",
  "desktop-raw": "apps/toolhost/src/mcp/desktop/desktop-raw.golden.json",
};

export function lireGolden(famille: string): Golden {
  const chemin = CHEMINS_GOLDENS[famille];
  if (chemin === undefined) throw new Error(`no golden for family: ${famille}`);
  return JSON.parse(readFileSync(new URL(`../../../${chemin}`, import.meta.url), "utf-8")) as Golden;
}

const todoItem = py.model(
  { content: py.str(), status: py.optional(py.str()).defaut("") },
  { extra: "ignore", classe: "TodoItem" },
);

/** Signatures Python réelles de todowrite, memory et session_search (FastMCP les valide par TypeAdapter). */
export const SIGNATURES_REELLES: Record<string, Signature> = {
  todowrite: { fonction: "todowrite", parametres: { todos: py.list(todoItem) } },
  memory: {
    fonction: "memory",
    parametres: {
      action: py.literal("add", "replace", "remove", "rewrite"),
      store: py.literal("memory", "user"),
      content: py.optional(py.str()).defaut(null),
      target: py.optional(py.str()).defaut(null),
      old_text: py.optional(py.str()).defaut(null),
      title: py.optional(py.str()).defaut(null),
    },
  },
  session_search: {
    fonction: "session_search",
    parametres: {
      query: py.str().defaut(""),
      limit: py.int().defaut(5),
      ref: py.optional(py.int()).defaut(null),
    },
  },
};

const nonPorte = (): never => {
  throw new Error("traitement non porté (B3-00 : socle seulement)");
};

/** Familles todo et memory du socle, dans l'ordre d'enregistrement (memory avant todo). */
export function famillesTodoMemory(): [string, DefinitionOutil[]][] {
  const outils = (famille: string): DefinitionOutil[] =>
    lireGolden(famille).outils.map((d) =>
      outilDuGolden(lireGolden(famille), d["name"] as string, {
        signature: (SIGNATURES_REELLES[d["name"] as string] as Signature).parametres,
        traiter: nonPorte,
      }),
    );
  return [
    ["memory", outils("memory")],
    ["todo", outils("todo")],
  ];
}
