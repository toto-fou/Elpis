// SPDX-License-Identifier: MIT
/** apps/core/test/tools/builtin/task/roster.test.ts — agents du compte et définition de `task` contre les vecteurs de la référence des tests (écarts voulus déclarés). */
import "../../../moteur-environnement";

import { mkdtempSync, rmSync } from "node:fs";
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
import { astral, lireVecteurs } from "../../../vecteurs-moteur";
import { deplier } from "../../../loop/aides";
import { ecartDefinitionTache } from "./ecart-tache";

const V = deplier(lireVecteurs<unknown>("outils-taches")) as {
  defaut: string[];
  validations: { entree: unknown; sortie: Dict[] | null; erreur: string | null }[];
  rosters: { entree: unknown[]; roster: [string, Dict][]; definition: Dict; actifs: boolean }[];
  apercus: [unknown, number, string][];
  historiques: [unknown[], Dict[]][];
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

const RESUME_PR_REFERENCE = "branches, commits and opens the pull request for work already in the tree";

/** Spec de la référence portée au TS (écarts voulus) : plus d'`inherit_config` (aucun agent ne reprend la configuration du parent) ; `pr` rend la commande de publication au lieu de publier. */
function sansHeritageConfig(d: Dict): Dict {
  const spec = Object.fromEntries(Object.entries(d).filter(([k]) => k !== "inherit_config"));
  if (spec["persona_stem"] === "AGENT_TASK_PR" && spec["summary"] === RESUME_PR_REFERENCE)
    spec["summary"] = "branches and commits work already in the tree, then hands back the publish command";
  return spec;
}

function versPython(s: AgentSpec): Dict {
  return {
    persona_stem: s.personaStem,
    summary: s.summary,
    filter_categories: s.filterCategories,
    allowed_tool_names: s.allowedToolNames ? [...s.allowedToolNames].sort() : null,
    max_iters: s.maxIters,
    persona_text: s.personaText,
    mcp_server_ids: s.mcpServerIds,
  };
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

/** Retired vector cases: an astral prompt over 16000 UTF-16 units is refused or cut now, while the vector counted 16000 code points. */
function promptOverCap(entree: unknown): boolean {
  return (
    Array.isArray(entree) &&
    entree.some((e: unknown) => {
      const prompt = (e as { prompt?: unknown } | null)?.prompt;
      return typeof prompt === "string" && prompt.trim().length > 16000 && astral(prompt);
    })
  );
}

/** A value Python's `str(v or "")` turned into text: a number other than 0, `true`, or a non-empty list or object. */
const truthyNonText = (v: unknown): boolean =>
  v !== null &&
  v !== undefined &&
  typeof v !== "string" &&
  v !== false &&
  v !== 0 &&
  !(Array.isArray(v) && v.length === 0) &&
  !(typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 0);

/** A value Python's truthiness read as an empty list: `false`, 0, `""` or an empty object. */
const falsyNonList = (v: unknown): boolean =>
  v === false ||
  v === 0 ||
  v === "" ||
  (typeof v === "object" && v !== null && !Array.isArray(v) && Object.keys(v).length === 0);

/** An entry holding a form only Python's coercions read: a non-text value where text is read (name, prompt, description, a category or a server id), a falsy value that is no list where a list is posted, a boolean or digits with `_` or non-ASCII digits for max_iters, U+001C..U+001F inside a description (Python's `split` cut there). */
function coercedByPython(entree: unknown, posted: boolean): boolean {
  if (!Array.isArray(entree)) return false;
  return entree.some((e: unknown) => {
    if (typeof e !== "object" || e === null || Array.isArray(e)) return false;
    const f = (k: string): unknown => Object.getOwnPropertyDescriptor(e, k)?.value;
    if (["name", "prompt", "description"].some((k) => truthyNonText(f(k)))) return true;
    const description = f("description");
    const codes = (s: string): number[] => Array.from(s, (c) => c.codePointAt(0) ?? 0);
    if (typeof description === "string" && codes(description).some((k) => k >= 0x1c && k <= 0x1f))
      return true;
    for (const k of ["tool_categories", "mcp_server_ids"]) {
      const v = f(k);
      if (Array.isArray(v) ? v.some(truthyNonText) : posted && falsyNonList(v)) return true;
    }
    const iters = f("max_iters");
    return (
      typeof iters === "boolean" ||
      (typeof iters === "string" && (iters.includes("_") || codes(iters).some((k) => k > 0x7f)))
    );
  });
}

describe("agents du compte et définition (vecteurs Python)", () => {
  it("validation des custom_agents : liste canonique ou ValueError au message exact", () => {
    expect(customDefaultCategories()).toEqual(V.defaut);
    // Changed (F3.3): a field is read in its own form, never through Python's `str`; rows whose entry holds a coerced form may differ, and only those do (55 of 500).
    // Row 164 among them: an empty object or list among the server ids does not read and is refused, where Python's truthiness skipped it.
    const changed: number[] = [];
    for (const [i, v] of V.validations.entries()) {
      if (promptOverCap(v.entree)) continue;
      installerTokenHex(compteurHex());
      if (coercedByPython(v.entree, true)) {
        let got: unknown;
        try {
          got = { sortie: validateCustomAgents(structuredClone(v.entree), []) };
        } catch (e) {
          got = { erreur: e instanceof Error ? e.message : String(e) };
        }
        if (
          JSON.stringify(got) !==
          JSON.stringify(v.erreur === null ? { sortie: v.sortie } : { erreur: v.erreur })
        )
          changed.push(i);
        continue;
      }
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
    expect(changed).toHaveLength(55);
  });

  it("roster effectif, définition de l'outil et présence d'agents", () => {
    // Changed (F3.3): a stored field is read in its own form, never through Python's `str`; rows whose entry holds a coerced form may differ, and only those do (80 of 490).
    let changed = 0;
    for (const r of V.rosters) {
      if (promptOverCap(r.entree)) continue;
      installerTokenHex(compteurHex());
      const roster = agentsRoster(structuredClone(r.entree));
      if (coercedByPython(r.entree, false)) {
        const same =
          JSON.stringify([...roster].map(([n, s]) => [n, versPython(s)])) ===
            JSON.stringify((r.roster as [string, Dict][]).map(([n, d]) => [n, sansHeritageConfig(d)])) &&
          JSON.stringify(buildDefinition(roster)) === JSON.stringify(ecartDefinitionTache(r.definition)) &&
          hasActiveAgents(r.entree) === r.actifs;
        if (!same) changed += 1;
        continue;
      }
      expect([...roster].map(([n, s]) => [n, versPython(s)])).toStrictEqual(
        (r.roster as [string, Dict][]).map(([n, d]) => [n, sansHeritageConfig(d)]),
      );
      expect(buildDefinition(roster)).toStrictEqual(ecartDefinitionTache(r.definition));
      expect(hasActiveAgents(r.entree)).toBe(r.actifs);
    }
    expect(changed).toBe(80);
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
    // Retired: the four astral previews cut a 150-emoji text at a code-point count that is now a UTF-16 count.
    // Retired: U+001C closes a text for Python's `str.split` only (four rows of a text that ends with it).
    for (const [v, m, attendu] of V.apercus)
      if (!astral(v) && !(typeof v === "string" && v.includes("\u001c"))) expect(preview(v, m)).toBe(attendu);
    for (const [b, t, attendu] of V.noms_libres) {
      installerTokenHex(compteurHex());
      expect(freeAgentName(b, new Set(t))).toBe(attendu);
    }
    // Retired: `true` was the budget 1 for Python's int(); a boolean is no number.
    for (const [v, attendu] of V.budgets) if (typeof v !== "boolean") expect(normMaxIters(v)).toBe(attendu);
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
