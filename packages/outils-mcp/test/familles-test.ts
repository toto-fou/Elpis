// SPDX-License-Identifier: MIT
/** packages/outils-mcp/test/familles-test.ts — équivalents TS minimaux des familles Python todo et memory : définitions des goldens, signatures pydantic, traitements non portés. */
import { readFileSync } from "node:fs";

import { py } from "@elpis/http";

import { avant } from "../src/arguments";
import type { Signature } from "../src/arguments";
import { outilDuGolden } from "../src/goldens";
import type { Golden } from "../src/goldens";
import type { DefinitionOutil } from "../src/serveur";

/** Where each family's frozen tools/list now lives, next to the code that serves it (relative to the repository root). */
export const CHEMINS_GOLDENS: Readonly<Record<string, string>> = {
  todo: "apps/core/src/outils/todo/todo.golden.json",
  memory: "apps/core/src/memoire/memory.golden.json",
  skill: "apps/core/src/outils/mcp/skill.golden.json",
  chart: "apps/core/src/outils/mcp/chart.golden.json",
  fs: "apps/toolhost/src/mcp/fs/fs.golden.json",
  git: "apps/toolhost/src/mcp/git/git.golden.json",
  shell: "apps/toolhost/src/mcp/shell/shell.golden.json",
  office: "apps/toolhost/src/mcp/office/office.golden.json",
  browser: "apps/toolhost/src/mcp/browser/browser.golden.json",
  skill_run: "apps/toolhost/src/mcp/skill-run/skill-run.golden.json",
  desktop: "apps/toolhost/src/mcp/desktop/desktop.golden.json",
  "desktop-brut": "apps/toolhost/src/mcp/desktop/desktop-raw.golden.json",
};

export function lireGolden(famille: string): Golden {
  const chemin = CHEMINS_GOLDENS[famille];
  if (chemin === undefined) throw new Error(`no golden for family: ${famille}`);
  return JSON.parse(readFileSync(new URL(`../../../${chemin}`, import.meta.url), "utf-8")) as Golden;
}

const todoItem = avant(
  py.model(
    { content: py.str(), status: py.optional(py.str()).defaut("") },
    { extra: "ignore", classe: "TodoItem" },
  ),
  (d) => (typeof d === "string" ? { content: d } : d),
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

/** Familles todo et memory du socle, dans l'ordre d'enregistrement Python (memory avant todo). */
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
