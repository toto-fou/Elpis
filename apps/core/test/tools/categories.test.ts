// SPDX-License-Identifier: MIT
/** apps/core/test/tools/categories.test.ts — registre des catégories d'outils et traits : extraction, scénarios d'ingestion et de cache disque (enregistrements). */
import { DOSSIER_MOTEUR } from "../moteur-environnement";

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LLAMA_TOOL_SERIAL_PREFIXES } from "../../src/llm/constantes";
import {
  allToolNames,
  categorize,
  cheminCacheCategories,
  extractAnnotations,
  extractCategory,
  extractPolicy,
  getCategories,
  getHiddenCategories,
  getRegistry,
  getToolCategoriesDict,
  ingestTools,
  isHidden,
  normalizeDescriptor,
  registrySource,
  reinitialiserRegistre,
  toolInfo,
  toolPolicy,
  toolsDeniedFor,
} from "../../src/tools/categories";
import { installerManifesteMcp } from "../../src/tools/ports";
import { readToolDescriptors } from "../../src/tools/tool-descriptor-schema";
import type { ToolDescriptor } from "../../src/tools/tool-descriptor-schema";
import { toolTraits } from "../../src/tools/traits";

type Dict = Record<string, unknown>;
type Paire<T> = [T, unknown];

interface Etat {
  etape:
    "initial" | ["ingest", unknown[], string | null] | ["cache", string] | ["manifeste", string[] | "leve"];
  retour?: unknown;
  registre: unknown;
  categories: unknown;
  categories_toutes: unknown;
  dict: unknown;
  dict_visibles: unknown;
  noms: unknown;
  noms_visibles: unknown;
  caches: unknown;
  source: unknown;
  categorize: Paire<string | null>[];
  is_hidden: Paire<string | null>[];
  policy: Paire<string | null>[];
  info: Paire<string | null>[];
  refuses: Paire<string | null>[];
  refuses_sans_repli: unknown;
  traits: Paire<string | null>[];
  fichier: unknown;
}

interface Vecteurs {
  prefixes_seriels: string[];
  extractions: { outil: unknown; categorie: unknown; annotations: unknown; politique: unknown }[];
  descripteurs: { nom: string; expedie: Dict | null; descripteur: unknown }[];
  traits_objets: { nom: string; outil: Dict | null; valeur: unknown }[];
  scenarios: { nom: string; etapes: Etat[] }[];
}

const v = JSON.parse(
  readFileSync(new URL("../vecteurs/outils-categories.json", import.meta.url), "utf-8"),
) as Vecteurs;

afterEach(() => {
  installerManifesteMcp(null);
  vi.restoreAllMocks();
});

function trie(ensemble: Set<string>): string[] {
  return [...ensemble].sort();
}

function descriptor(row: unknown): ToolDescriptor {
  const d = readToolDescriptors([row], "vectors")[0];
  if (d === undefined) throw new Error(`descriptor does not read: ${JSON.stringify(row)}`);
  return d;
}

function traits(nom: string | null, outil: Dict | null = null): Dict {
  const t = toolTraits(nom, outil === null ? null : descriptor(outil));
  return { serial: t.serial, replay_safe: t.replaySafe, read_only: t.readOnly, mutates: t.mutates };
}

/** The cache file as JSON, `"illisible"` when it does not parse, null when absent. */
function lireFichier(chemin: string): unknown {
  if (!existsSync(chemin)) return null;
  try {
    return JSON.parse(readFileSync(chemin, "utf-8"));
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    return "illisible";
  }
}

function verifier(etat: Etat, fichier: string, contexte: string): void {
  const c = (quoi: string): string => `${contexte} › ${quoi}`;
  expect(getRegistry(), c("registre")).toEqual(etat.registre);
  expect(getCategories(), c("categories")).toEqual(etat.categories);
  expect(getCategories(true), c("categories_toutes")).toEqual(etat.categories_toutes);
  expect(getToolCategoriesDict(), c("dict")).toEqual(etat.dict);
  expect(getToolCategoriesDict(false), c("dict_visibles")).toEqual(etat.dict_visibles);
  expect(trie(allToolNames()), c("noms")).toEqual(etat.noms);
  expect(trie(allToolNames(false)), c("noms_visibles")).toEqual(etat.noms_visibles);
  expect(getHiddenCategories(), c("caches")).toEqual(etat.caches);
  expect(registrySource(), c("source")).toEqual(etat.source);
  for (const [n, a] of etat.categorize) expect(categorize(n), c(`categorize ${n}`)).toEqual(a);
  for (const [n, a] of etat.is_hidden) expect(isHidden(n), c(`is_hidden ${n}`)).toEqual(a);
  for (const [n, a] of etat.policy) expect(toolPolicy(n), c(`policy ${n}`)).toEqual(a);
  for (const [n, a] of etat.info) expect(toolInfo(n), c(`info ${n}`)).toEqual(a);
  for (const [r, a] of etat.refuses)
    expect(trie(toolsDeniedFor(r, ["ask_user", "repli"])), c(`refuses ${r}`)).toEqual(a);
  expect(trie(toolsDeniedFor("subagent")), c("refuses sans repli")).toEqual(etat.refuses_sans_repli);
  for (const [n, a] of etat.traits) expect(traits(n), c(`traits ${n}`)).toEqual(a);
  const attendu = etat.fichier === "= registre" ? JSON.parse(JSON.stringify(getRegistry())) : etat.fichier;
  expect(lireFichier(fichier), c("fichier")).toEqual(attendu);
}

describe("registre des catégories et traits des outils (enregistrements)", () => {
  it("préfixes sériels par défaut", () => {
    expect(LLAMA_TOOL_SERIAL_PREFIXES).toEqual(v.prefixes_seriels);
  });

  it("extraction de catégorie, d'annotations et de politique", () => {
    expect(v.extractions.length).toBeGreaterThan(20);
    for (const e of v.extractions) {
      const contexte = JSON.stringify(e.outil);
      const outil = descriptor(e.outil);
      expect(extractCategory(outil), contexte).toEqual(e.categorie);
      expect(extractAnnotations(outil), contexte).toEqual(e.annotations);
      expect(extractPolicy(outil), contexte).toEqual(e.politique);
    }
  });

  it("descripteurs canoniques", () => {
    for (const d of v.descripteurs)
      expect(normalizeDescriptor(d.nom, d.expedie), JSON.stringify(d.expedie)).toEqual(d.descripteur);
  });

  it("traits d'un objet de list_tools()", () => {
    reinitialiserRegistre({ cheminCache: path.join(DOSSIER_MOTEUR, "traits", "cache.json") });
    for (const t of v.traits_objets)
      expect(traits(t.nom, t.outil), JSON.stringify(t.outil)).toEqual(t.valeur);
  });

  for (const scenario of v.scenarios) {
    it(`scénario ${scenario.nom}`, () => {
      const fichier = path.join(DOSSIER_MOTEUR, scenario.nom, "user_db", ".tool_categories_cache.json");
      reinitialiserRegistre({ cheminCache: fichier });
      installerManifesteMcp({ defaultOnCategories: () => [] });
      for (const etat of scenario.etapes) {
        const etape = etat.etape;
        if (etape !== "initial" && etape[0] === "ingest") {
          const retour = ingestTools(etape[1] as never, etape[2]);
          expect(retour, `${scenario.nom} › retour`).toEqual(etat.retour);
        } else if (etape !== "initial" && etape[0] === "cache") {
          mkdirSync(path.dirname(fichier), { recursive: true });
          writeFileSync(fichier, etape[1], "utf-8");
          reinitialiserRegistre();
        } else if (etape !== "initial") {
          const actives = etape[1];
          installerManifesteMcp({
            defaultOnCategories: () => {
              if (actives === "leve") throw new Error("mcp.json illisible");
              return actives;
            },
          });
        }
        verifier(etat, fichier, `${scenario.nom} › ${JSON.stringify(etape).slice(0, 60)}`);
      }
    });
  }
});

describe("cache disque partagé avec l'admin", () => {
  const outil = (nom: string, cat: string): Dict => ({ name: nom, _meta: { category: { name: cat } } });

  it("écrit un JSON complet par renommage, sans temporaire laissé", () => {
    const dossier = path.join(DOSSIER_MOTEUR, "ecriture");
    reinitialiserRegistre({ cheminCache: path.join(dossier, "sous", "cache.json") });
    for (let i = 0; i < 20; i++) ingestTools([outil(`a${i}`, "fs"), outil(`b${i}`, "git")], `s${i % 3}`);
    expect(cheminCacheCategories()).toBe(path.join(dossier, "sous", "cache.json"));
    expect(readdirSync(path.join(dossier, "sous"))).toEqual(["cache.json"]);
    expect(JSON.parse(readFileSync(cheminCacheCategories(), "utf-8")).source).toBe("live");
  });

  it("un process sans pool lit le cache d'un autre, mémorisé 5 s", () => {
    const fichier = path.join(DOSSIER_MOTEUR, "ttl", "cache.json");
    reinitialiserRegistre({ cheminCache: fichier });
    ingestTools([outil("x", "fs")]);
    reinitialiserRegistre();
    let maintenant = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => maintenant);
    expect(categorize("x")).toBe("fs");
    writeFileSync(fichier, JSON.stringify({ descriptors: {}, tool_to_category: { x: "git" } }));
    maintenant += 4_999;
    expect(categorize("x")).toBe("fs");
    maintenant += 2;
    expect(categorize("x")).toBe("git");
  });

  it("un fichier de cache illisible ou absent laisse un registre vide (« inconnu »)", () => {
    const fichier = path.join(DOSSIER_MOTEUR, "illisible", "cache.json");
    mkdirSync(path.dirname(fichier), { recursive: true });
    writeFileSync(fichier, "{tronqué");
    reinitialiserRegistre({ cheminCache: fichier });
    expect(registrySource()).toBe("empty");
    expect(getToolCategoriesDict()).toEqual({});
    expect(toolsDeniedFor("subagent", ["ask_user"])).toEqual(new Set(["ask_user"]));
  });
});

describe("catégorie servie par deux services intégrés (écart au Python)", () => {
  const outil = (nom: string, cat: string): Dict => ({ name: nom, _meta: { category: { name: cat } } });

  it("skill (familles du compte) et skill_run (hôte d'outils) : les outils des deux restent listés, quel que soit l'ordre", () => {
    for (const ordre of [
      ["elpis-skill", "elpis-skill-run"],
      ["elpis-skill-run", "elpis-skill"],
    ]) {
      reinitialiserRegistre({ cheminCache: path.join(DOSSIER_MOTEUR, "deux-sources", "cache.json") });
      const lots: Record<string, Dict[]> = {
        "elpis-skill": [outil("skill_save", "skill"), outil("ask_user", "skill")],
        "elpis-skill-run": [outil("skill_run_script", "skill"), outil("read_file", "fs")],
      };
      for (const source of ordre) ingestTools(lots[source], source);
      const outils = new Set(getToolCategoriesDict()["skill"]);
      expect(outils, ordre.join(" puis ")).toEqual(new Set(["skill_save", "ask_user", "skill_run_script"]));
      expect(getCategories().find((c) => c.name === "skill")?.tools.length, ordre.join(" puis ")).toBe(3);
    }
  });

  it("un service qui se relit remplace sa seule part de la catégorie", () => {
    reinitialiserRegistre({ cheminCache: path.join(DOSSIER_MOTEUR, "deux-sources-relu", "cache.json") });
    ingestTools([outil("skill_save", "skill"), outil("ask_user", "skill")], "elpis-skill");
    ingestTools([outil("skill_run_script", "skill")], "elpis-skill-run");
    ingestTools([outil("skill_save", "skill")], "elpis-skill");
    expect(getToolCategoriesDict()["skill"]).toEqual(["skill_save", "skill_run_script"]);
  });
});

describe("cache file with values nothing writes", () => {
  const entry = (nom: string): Dict => ({
    name: nom,
    label: nom,
    icon: "ph-x",
    color: "slate",
    hidden: false,
    tools: [`${nom}_a`],
  });
  const base = { descriptors: { git: entry("git") }, tool_to_category: { git_a: "git" } };

  function readCache(content: unknown): ReturnType<typeof getRegistry> {
    const fichier = path.join(DOSSIER_MOTEUR, `illisible-${++counter}`, "cache.json");
    mkdirSync(path.dirname(fichier), { recursive: true });
    writeFileSync(fichier, typeof content === "string" ? content : JSON.stringify(content));
    reinitialiserRegistre({ cheminCache: fichier });
    return getRegistry();
  }
  let counter = 0;

  it("a key that does not read is absent: its default, the rest of the file stays", () => {
    for (const key of ["tool_policy", "tool_descriptions", "tool_annotations"]) {
      for (const bad of [["pas un dict"], "x", 5]) {
        const reg = readCache({ ...base, tool_policy: { git_a: { serial: true } }, [key]: bad });
        expect(reg.tool_to_category, `${key} ${JSON.stringify(bad)}`).toEqual({ git_a: "git" });
        expect(reg.source).toBe("live");
        if (key === "tool_policy") expect(reg.tool_policy).toEqual({});
        else expect(reg.tool_policy).toEqual({ git_a: { serial: true } });
      }
    }
  });

  it("a policy key that does not read takes its restrictive value, the other keys stay", () => {
    const reg = readCache({
      ...base,
      tool_policy: {
        good: { serial: false, replay_safe: true, deny_for: ["routine"] },
        b: { serial: "yes", replay_safe: false, deny_for: ["subagent"] },
        c: { serial: false, replay_safe: "no", deny_for: "subagent" },
        d: { timeout_s: "30", prune: 5 },
        e: "not an object",
        f: { timeout_s: null },
      },
    });
    expect(reg.tool_policy).toEqual({
      good: { serial: false, replay_safe: true, deny_for: ["routine"] },
      b: { serial: true, replay_safe: false, deny_for: ["subagent"] },
      c: { serial: false, replay_safe: false, deny_for: ["subagent", "routine"] },
      d: {},
      e: { serial: true, replay_safe: false, deny_for: ["subagent", "routine"] },
      f: {},
    });
  });

  it("a timeout that is not a finite number leaves the entry without it", () => {
    expect(
      readCache(
        '{"descriptors": {}, "tool_to_category": {"a": "fs"}, "tool_policy": {"a": {"timeout_s": NaN}}}',
      ).tool_policy,
    ).toEqual({ a: {} });
  });

  it("a file without readable descriptors or tool table is no registry", () => {
    for (const content of [
      "{pas du json",
      { descriptors: [] },
      { descriptors: {} },
      [1, 2],
      "",
      { ...base, descriptors: { git: { name: "git" } } },
    ]) {
      readCache(content);
      expect(registrySource(), JSON.stringify(content)).toBe("empty");
    }
  });
});
