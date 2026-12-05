// SPDX-License-Identifier: MIT
/** apps/core/test/tools/builtin/task/roster.test.ts — agents du compte et définition de `task` contre les enregistrements. */
import "../../../moteur-environnement";

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { brancherJournal, resetWarnThrottle } from "@elpis/common";

import type { Dict } from "@elpis/common";

import { CustomAgentsError } from "../../../../src/erreur-bilingue";
import { installerFileLlm, installerTokenHex } from "../../../../src/loop/ports";
import type { AgentSpec } from "../../../../src/tools/builtin/task";
import {
  agentsRoster,
  buildDefinition,
  customDefaultCategories,
  freeAgentName,
  hasActiveAgents,
  normMaxIters,
  preview,
  validateCustomAgents,
} from "../../../../src/tools/builtin/task";
import { normMaxItersStrict } from "../../../../src/tools/builtin/task/fiche-agent";
import { installerManifesteMcp } from "../../../../src/tools/ports";
import { deplier } from "../../../loop/aides";

const V = deplier(
  JSON.parse(readFileSync(new URL("../../../vecteurs/outils-taches.json", import.meta.url), "utf-8")),
) as {
  defaut: string[];
  validations: { entree: unknown; sortie: Dict[] | null; erreur: string | null }[];
  rosters: { entree: unknown[]; roster: [string, Dict][]; definition: Dict; actifs: boolean }[];
  apercus: [unknown, number, string][];
  noms_libres: [string, string[], string][];
  budgets: [unknown, number | null][];
};

function compteurHex(): (n: number) => string {
  let i = 0;
  return (n) =>
    (++i)
      .toString(16)
      .padStart(2 * n, "0")
      .slice(-2 * n);
}

/** An agent spec as recorded: its sets (tool names, extra denials) are sorted lists in the file. */
function specAsJson(s: AgentSpec): Dict {
  return Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v instanceof Set ? [...v].sort() : v]));
}

beforeEach(() => {
  installerManifesteMcp({ defaultOnCategories: () => [] });
  process.env["ELPIS_TASK_RESUME_DIR"] = mkdtempSync(path.join(tmpdir(), "elpis-reprise-"));
});
afterEach(() => {
  installerManifesteMcp(null);
  installerTokenHex(null);
  installerFileLlm(null);
  rmSync(process.env["ELPIS_TASK_RESUME_DIR"]!, { recursive: true, force: true });
  delete process.env["ELPIS_TASK_RESUME_DIR"];
});

describe("agents du compte et définition (enregistrements)", () => {
  it("validation des custom_agents : liste canonique ou erreur au message exact", () => {
    expect(customDefaultCategories()).toEqual(V.defaut);
    for (const v of V.validations) {
      installerTokenHex(compteurHex());
      if (v.erreur === null)
        expect(validateCustomAgents(structuredClone(v.entree), []), JSON.stringify(v.entree)).toStrictEqual(
          v.sortie,
        );
      else {
        let leve: unknown = null;
        try {
          validateCustomAgents(structuredClone(v.entree), []);
        } catch (e) {
          leve = e;
        }
        expect(leve, JSON.stringify(v.entree)).toBeInstanceOf(CustomAgentsError);
        expect((leve as Error).message).toBe(v.erreur);
      }
    }
  });

  it("roster effectif, définition de l'outil et présence d'agents", () => {
    for (const r of V.rosters) {
      installerTokenHex(compteurHex());
      const roster = agentsRoster(structuredClone(r.entree));
      expect([...roster].map(([n, s]) => [n, specAsJson(s)])).toEqual(r.roster);
      expect(buildDefinition(roster)).toStrictEqual(r.definition);
      expect(hasActiveAgents(r.entree)).toBe(r.actifs);
    }
    expect(
      hasActiveAgents(
        ["explore", "implement", "verify", "web", "pr"].map((name) => ({ name, enabled: false })),
      ),
    ).toBe(false);
  });

  it("the prompt cap counts UTF-16 units on a new or edited prompt, never on a stored one", () => {
    const long = "😀".repeat(9000);
    expect(() => validateCustomAgents([{ name: "mon-agent", prompt: long }], [])).toThrow(
      /prompt too long|prompt trop long/u,
    );
    const stored = [{ name: "mon-agent", prompt: long }];
    expect(validateCustomAgents(stored, stored)[0]?.["prompt"]).toBe(long);
    expect(() => validateCustomAgents([{ name: "mon-agent", prompt: `${long}!` }], stored)).toThrow(
      /prompt too long|prompt trop long/u,
    );
  });

  it("aperçus, noms libres, budgets", () => {
    for (const [v, m, attendu] of V.apercus) expect(preview(v, m)).toBe(attendu);
    for (const [b, t, attendu] of V.noms_libres) {
      installerTokenHex(compteurHex());
      expect(freeAgentName(b, new Set(t))).toBe(attendu);
    }
    for (const [v, attendu] of V.budgets) expect(normMaxIters(v)).toBe(attendu);
  });

  it("normMaxIters (lecture) : tout ce qui n'est pas un entier utilisable donne null, un infini aussi ; à l'écriture l'infini lève une RangeError", () => {
    for (const v of ["abc", Number.NaN, [], {}, "1e3", Infinity, -Infinity])
      expect(normMaxIters(v), String(v)).toBeNull();
    for (const v of [Infinity, -Infinity]) expect(() => normMaxItersStrict(v), String(v)).toThrow(RangeError);
    expect(() => validateCustomAgents([{ name: "agent-a", prompt: "p", max_iters: Infinity }], [])).toThrow(
      "max_iters is not a finite number",
    );
  });
});

describe("MCP server ids of an agent: a whole number is its digits; an id that does not read never opens the default categories", () => {
  const spec = (entries: unknown[]): unknown => {
    const s = agentsRoster(entries).get("a1");
    return s === undefined ? null : [s.filterCategories, s.mcpServerIds];
  };

  it("saved: a whole number id is kept as its digits, so the agent gets no default category", () => {
    expect(validateCustomAgents([{ name: "a1", prompt: "p", mcp_server_ids: [5] }], [])).toEqual([
      { name: "a1", description: "", prompt: "p", tool_categories: [], mcp_server_ids: ["5"] },
    ]);
    expect(
      validateCustomAgents([{ name: "a1", prompt: "p", mcp_server_ids: [" s1 ", 7, "s1", 7] }], []),
    ).toEqual([
      { name: "a1", description: "", prompt: "p", tool_categories: [], mcp_server_ids: ["s1", "7"] },
    ]);
  });

  it("saved: an item naming no server (blank or longer text, null) is skipped as before", () => {
    expect(
      validateCustomAgents(
        [{ name: "a1", prompt: "p", mcp_server_ids: ["", " ", null, "x".repeat(65), "s1"] }],
        [],
      ),
    ).toEqual([{ name: "a1", description: "", prompt: "p", tool_categories: [], mcp_server_ids: ["s1"] }]);
  });

  it("saved: an id of another form does not read and is refused, naming the field", () => {
    for (const id of [{}, [], { id: "s2" }, ["s2"], true, false, 1.5]) {
      let thrown: unknown = null;
      try {
        validateCustomAgents([{ name: "a1", prompt: "p", mcp_server_ids: ["s1", id] }], []);
      } catch (e) {
        thrown = e;
      }
      expect(thrown, JSON.stringify(id)).toBeInstanceOf(CustomAgentsError);
      expect((thrown as Error).message).toContain("mcp_server_ids");
    }
  });

  it("read back: the readable ids are kept, whole numbers as digits; an id that does not read is skipped with a trace and never opens the default categories", () => {
    const warns: string[] = [];
    resetWarnThrottle();
    brancherJournal(() => ({
      debug: () => undefined,
      info: () => undefined,
      warn: (...a: unknown[]) => void warns.push(a.join(" ")),
      error: () => undefined,
    }));
    try {
      expect(spec([{ name: "a1", prompt: "p", mcp_server_ids: [5] }])).toEqual([[], ["5"]]);
      expect(warns).toEqual([]);
      expect(spec([{ name: "a1", prompt: "p", mcp_server_ids: [5, {}, " s1 "] }])).toEqual([[], ["5", "s1"]]);
      expect(spec([{ name: "a1", prompt: "p", mcp_server_ids: [{}] }])).toEqual([[], []]);
      expect(spec([{ name: "a1", prompt: "p", mcp_server_ids: [true, null] }])).toEqual([[], []]);
      expect(spec([{ name: "a1", prompt: "p", mcp_server_ids: ["", null] }])).toEqual([
        customDefaultCategories(),
        [],
      ]);
      expect(spec([{ name: "a1", prompt: "p" }])).toEqual([customDefaultCategories(), []]);
    } finally {
      brancherJournal(null);
    }
    expect(warns.join("\n")).toContain("agent 'a1'");
    expect(warns.join("\n")).toContain("mcp_server_ids");
  });
});
