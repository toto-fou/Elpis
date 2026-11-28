// SPDX-License-Identifier: MIT
/** apps/core/test/tools/categories.test.ts — registre des catégories d'outils et traits : extraction, scénarios d'ingestion et de cache disque (vecteurs Python). */
import { DOSSIER_MOTEUR } from "../moteur-environnement";

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { comparePointsDeCode } from "@elpis/common";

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
import { decoder, lireVecteurs, rejouer } from "../vecteurs-moteur";
import type { Attendu } from "../vecteurs-moteur";

type Dict = Record<string, unknown>;
type Paire<T> = [T, Attendu];

interface Etat {
  etape:
    "initial" | ["ingest", unknown[], string | null] | ["cache", string] | ["manifeste", string[] | "leve"];
  retour?: Attendu;
  registre: Attendu;
  categories: Attendu;
  categories_toutes: Attendu;
  dict: Attendu;
  dict_visibles: Attendu;
  noms: Attendu;
  noms_visibles: Attendu;
  caches: Attendu;
  source: Attendu;
  categorize: Paire<string | null>[];
  is_hidden: Paire<string | null>[];
  policy: Paire<string | null>[];
  info: Paire<string | null>[];
  refuses: Paire<string | null>[];
  refuses_sans_repli: Attendu;
  traits: Paire<string | null>[];
  fichier: unknown;
}

interface Vecteurs {
  prefixes_seriels: string[];
  extractions: { outil: unknown; categorie: unknown; annotations: unknown; politique: unknown }[];
  descripteurs: { nom: string; expedie: Dict | null; descripteur: unknown }[];
  traits_objets: ({ nom: string; outil: unknown } & Attendu)[];
  scenarios: { nom: string; etapes: Etat[] }[];
}

const v = lireVecteurs<Vecteurs>("outils-categories");

/** Recorded rows of canonical descriptors that pin Python's `str()` of a non-text label or colour and the truthiness of text for `hidden`; the outcome that replaces each recorded one is written here. */
const RETIRED_DESCRIPTORS = new Map<string, unknown>([
  [
    JSON.stringify({ color: "" }),
    { name: "memory", label: "Mémoire", icon: "ph-brain", color: "", hidden: false, tools: [] },
  ],
  [
    JSON.stringify({ label: 0, icon: "ph-x", color: ["rouge"], hidden: "oui" }),
    { name: "inconnue", label: "inconnue", icon: "ph-x", color: "slate", hidden: false, tools: [] },
  ],
]);

/** Recorded rows that pin a side effect of Python's coercion on a malformed value (text of a number, `str()` of a list, truthiness of text, `float("nan")`): the outcome that replaces each recorded one is written here. */
const RETIRED_SPELLING_ROWS = 17;
const RETIRED_SPELLING_TRAITS = 1;
const RETIRED_EXTRACTIONS = new Map<string, { category?: unknown; annotations?: unknown; policy?: unknown }>(
  [
    // a category name that is a number was read as its text
    [{ name: "x", meta: { category: { name: 5 } } }, { category: [null, null] }],
    // a title that is a list was read as its Python spelling, and a read-only hint written as text was true
    [
      { name: "x", annotations: { title: ["a", "b"], readOnlyHint: "non" } },
      { annotations: { read_only: false } },
    ],
    // U+001C is white space for Python's `str.split` only
    [
      { name: "x", annotations: { title: "a\u0085b\u001cc\ufeffd" } },
      { annotations: { title: "a b\u001cc\ufeffd" } },
    ],
    // a null role was read as "none", a number prune as its text, `nan` and `1e400` as a timeout, `true` as 1, `1_5.5` as a number, `{}` as no policy, a role object as its repr, a list as true
    [
      {
        name: "x",
        meta: {
          policy: {
            timeout_s: "42",
            serial: 1,
            prune: " Head_Tail ",
            deny_for: ["Routine", "subagent", "routine", " ", null],
            junk: 1,
          },
        },
      },
      { policy: { timeout_s: 42, serial: true, prune: "head_tail", deny_for: ["routine", "subagent"] } },
    ],
    [
      {
        name: "x",
        meta: { policy: { timeout_s: 0, serial: 0, replay_safe: "", prune: 5, deny_for: "SubAgent" } },
      },
      { policy: { serial: true, replay_safe: false, deny_for: ["subagent"] } },
    ],
    [{ name: "x", meta: { policy: { timeout_s: "nan" } } }, { policy: {} }],
    [{ name: "x", meta: { policy: { timeout_s: "1e400" } } }, { policy: {} }],
    [{ name: "x", meta: { policy: { timeout_s: true } } }, { policy: {} }],
    [{ name: "x", meta: { policy: { timeout_s: " 1_5.5 " } } }, { policy: {} }],
    [{ name: "x", meta: { policy: { deny_for: { a: 1 } } } }, { policy: { deny_for: [] } }],
    [{ name: "x", meta: { policy: { replay_safe: [0], prune: null } } }, { policy: { replay_safe: false } }],
  ].map(([row, replacement]) => [JSON.stringify(row), replacement as never]),
);

afterEach(() => {
  installerManifesteMcp(null);
  vi.restoreAllMocks();
});

function trie(ensemble: Set<string>): string[] {
  return [...ensemble].sort(comparePointsDeCode);
}

/** The descriptor a vector row stands for (the row holds no name when the tool is only known by the name beside it). */
/** A recorded descriptor as a server sends it: the vectors name `_meta` the way Python's tool objects do (`meta`). */
function fromVector(row: unknown): unknown {
  if (typeof row !== "object" || row === null) return row;
  const { meta, tags, ...rest } = row as Dict;
  const named = (c: unknown): boolean =>
    (typeof c === "string" && c.trim() !== "") ||
    (typeof c === "object" && c !== null && typeof (c as Dict)["name"] === "string");
  const category = typeof meta === "object" && meta !== null ? (meta as Dict)["category"] : undefined;
  // tags never counted beside a named category or when empty
  const keepTags = tags !== undefined && !(Array.isArray(tags) && tags.length === 0) && !named(category);
  // a single tag stood for the category of a tool that ships none
  if (keepTags && Array.isArray(tags) && tags.length === 1 && typeof tags[0] === "string")
    return {
      ...rest,
      _meta: { ...(typeof meta === "object" && meta !== null ? meta : {}), category: tags[0] },
    };
  return { ...rest, ...("meta" in row ? { _meta: meta } : {}), ...(keepTags ? { tags } : {}) };
}

/** Rows that only exercise a Python-object spelling no server sends (`tags`, `read_only_hint`, `_fastmcp`, a `meta` beside `_meta` or that is no object): retired. */
function usesRemovedSpelling(raw: unknown): boolean {
  if (typeof raw !== "object" || raw === null) return false;
  const original = raw as Dict;
  const row = fromVector(raw) as Dict;
  const ann = row["annotations"];
  const meta = row["_meta"];
  return (
    "tags" in row ||
    ("meta" in original &&
      ("_meta" in original || typeof original["meta"] !== "object" || original["meta"] === null)) ||
    (typeof ann === "object" && ann !== null && "read_only_hint" in ann) ||
    (typeof meta === "object" && meta !== null && "_fastmcp" in meta)
  );
}

function descriptor(row: unknown, name = "x"): ToolDescriptor {
  const d = readToolDescriptors(
    [fromVector(typeof row === "object" && row !== null && "name" in row ? row : { name, ...(row as Dict) })],
    "vectors",
  )[0];
  if (d === undefined) throw new Error(`descriptor does not read: ${JSON.stringify(row)}`);
  return d;
}

function traits(nom: string | null, outil: Dict | null = null): Dict {
  const t = toolTraits(nom, outil === null ? null : descriptor(outil, nom || "x"));
  return { serial: t.serial, replay_safe: t.replaySafe, read_only: t.readOnly, mutates: t.mutates };
}

/** Le fichier de cache tel que `json.loads` le lit (NaN et ±Infinity compris), `"illisible"` sinon. */
function lireFichier(chemin: string): unknown {
  if (!existsSync(chemin)) return null;
  const texte = readFileSync(chemin, "utf-8")
    .replace(/-Infinity/g, '{"$flottant":"-inf"}')
    .replace(/Infinity/g, '{"$flottant":"inf"}')
    .replace(/NaN/g, '{"$flottant":"nan"}');
  try {
    return decoder(JSON.parse(texte));
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    return "illisible";
  }
}

/** Scenarios whose recorded cache file holds a value only Python's coercion read (a policy that is no object, a NaN timeout): replaced by the explicit tests below. */
const RETIRED_SCENARIOS = new Map([
  [
    "cache_politique_illisible",
    "a policy table that is no object, an entry that is no object, an annotation entry that is no object raised AttributeError",
  ],
  ["cache_nan", "a NaN timeout in the file was kept as read"],
]);

/** What a scenario's recorded outcome becomes where the descriptor reading differs: a tool named by a number is no tool, a NaN or infinite timeout is no policy. */
function adapt(scenario: string, value: unknown): unknown {
  if (scenario === "noms_pieges") return withoutTool(value, "7");
  if (scenario === "politiques_extremes") return withoutPolicy(value, ["lent", "infini"]);
  return value;
}

function withoutTool(v: unknown, tool: string): unknown {
  if (Array.isArray(v)) return v.filter((x) => x !== tool).map((x) => withoutTool(x, tool));
  if (typeof v !== "object" || v === null) return v;
  return Object.fromEntries(
    Object.entries(v)
      .filter(([k]) => k !== tool)
      .map(([k, x]) => [k, withoutTool(x, tool)]),
  );
}

function withoutPolicy(v: unknown, tools: string[]): unknown {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return v;
  const o = v as Dict;
  const policies = o["tool_policy"];
  const rest =
    typeof policies === "object" && policies !== null
      ? { tool_policy: Object.fromEntries(Object.entries(policies).filter(([k]) => !tools.includes(k))) }
      : {};
  return { ...o, ...rest };
}

function adaptStep(scenario: string, etat: Etat): Etat {
  if (scenario === "noms_pieges") {
    const without = (a: unknown): unknown => withoutTool(a, "7");
    return {
      ...etat,
      registre: without(etat.registre) as Attendu,
      categories: without(etat.categories) as Attendu,
      categories_toutes: without(etat.categories_toutes) as Attendu,
      dict: without(etat.dict) as Attendu,
      dict_visibles: without(etat.dict_visibles) as Attendu,
      noms: without(etat.noms) as Attendu,
      noms_visibles: without(etat.noms_visibles) as Attendu,
      categorize: etat.categorize.map(([n, a]): Paire<string | null> => [
        n,
        n === "7" ? { valeur: "other" } : a,
      ]),
      fichier: etat.fichier === "= registre" ? etat.fichier : without(etat.fichier),
    };
  }
  if (scenario === "politiques_extremes") {
    const without = (a: unknown): unknown => withoutPolicy(a, ["lent", "infini"]);
    return {
      ...etat,
      registre: { valeur: without((etat.registre as { valeur: unknown }).valeur) } as Attendu,
      policy: etat.policy.map(([n, a]): Paire<string | null> => [
        n,
        n === "lent" || n === "infini" ? { valeur: {} } : a,
      ]),
      fichier: etat.fichier === "= registre" ? etat.fichier : without(etat.fichier),
    };
  }
  return etat;
}

function verifier(etat: Etat, fichier: string, contexte: string): void {
  const c = (quoi: string): string => `${contexte} › ${quoi}`;
  rejouer(() => getRegistry(), etat.registre, c("registre"));
  rejouer(() => getCategories(), etat.categories, c("categories"));
  rejouer(() => getCategories(true), etat.categories_toutes, c("categories_toutes"));
  rejouer(() => getToolCategoriesDict(), etat.dict, c("dict"));
  rejouer(() => getToolCategoriesDict(false), etat.dict_visibles, c("dict_visibles"));
  rejouer(() => trie(allToolNames()), etat.noms, c("noms"));
  rejouer(() => trie(allToolNames(false)), etat.noms_visibles, c("noms_visibles"));
  rejouer(() => getHiddenCategories(), etat.caches, c("caches"));
  rejouer(() => registrySource(), etat.source, c("source"));
  for (const [n, a] of etat.categorize) rejouer(() => categorize(n), a, c(`categorize ${n}`));
  for (const [n, a] of etat.is_hidden) rejouer(() => isHidden(n), a, c(`is_hidden ${n}`));
  for (const [n, a] of etat.policy) rejouer(() => toolPolicy(n), a, c(`policy ${n}`));
  for (const [n, a] of etat.info) rejouer(() => toolInfo(n), a, c(`info ${n}`));
  for (const [r, a] of etat.refuses)
    rejouer(() => trie(toolsDeniedFor(r, ["ask_user", "repli"])), a, c(`refuses ${r}`));
  rejouer(() => trie(toolsDeniedFor("subagent")), etat.refuses_sans_repli, c("refuses sans repli"));
  for (const [n, a] of etat.traits) rejouer(() => traits(n), a, c(`traits ${n}`));
  const attendu = etat.fichier === "= registre" ? getRegistry() : decoder(etat.fichier);
  expect(lireFichier(fichier), c("fichier")).toEqual(attendu);
}

describe("vecteurs Python de llm_core/_mcp_categories.py et _tool_traits.py", () => {
  it("préfixes sériels par défaut identiques", () => {
    expect(LLAMA_TOOL_SERIAL_PREFIXES).toEqual(v.prefixes_seriels);
  });

  it("extraction de catégorie, d'annotations et de politique", () => {
    let retiredRows = 0;
    for (const e of v.extractions) {
      if (usesRemovedSpelling(e.outil)) {
        retiredRows++;
        continue;
      }
      const contexte = JSON.stringify(e.outil);
      const outil = descriptor(e.outil);
      const retired = RETIRED_EXTRACTIONS.get(contexte);
      expect(extractCategory(outil), contexte).toEqual(retired?.category ?? decoder(e.categorie));
      // Retired: a title cut at 80 code points in the vector is cut at 80 UTF-16 units now.
      const titre = (e.annotations as { title?: unknown } | null)?.title;
      if (!(typeof titre === "string" && titre.length > 80))
        expect(extractAnnotations(outil), contexte).toEqual(retired?.annotations ?? decoder(e.annotations));
      expect(extractPolicy(outil), contexte).toEqual(retired?.policy ?? decoder(e.politique));
    }
    expect(retiredRows).toBe(RETIRED_SPELLING_ROWS);
    expect(RETIRED_EXTRACTIONS.size).toBe(
      v.extractions.filter((e) => RETIRED_EXTRACTIONS.has(JSON.stringify(e.outil))).length,
    );
  });

  it("descripteurs canoniques", () => {
    for (const d of v.descripteurs) {
      const retired = RETIRED_DESCRIPTORS.get(JSON.stringify(d.expedie));
      expect(normalizeDescriptor(d.nom, d.expedie), JSON.stringify(d.expedie)).toEqual(
        retired ?? d.descripteur,
      );
    }
  });

  it("traits d'un objet de list_tools()", () => {
    reinitialiserRegistre({ cheminCache: path.join(DOSSIER_MOTEUR, "traits", "cache.json") });
    for (const t of v.traits_objets.filter((x) => !usesRemovedSpelling(x.outil)))
      rejouer(() => traits(t.nom, t.outil as Dict | null), t, JSON.stringify(t.outil));
  });

  it("counts the trait rows retired for a Python-object spelling", () => {
    expect(v.traits_objets.filter((t) => usesRemovedSpelling(t.outil)).length).toBe(RETIRED_SPELLING_TRAITS);
  });

  for (const scenario of v.scenarios.filter((x) => !RETIRED_SCENARIOS.has(x.nom))) {
    it(`scénario ${scenario.nom}`, () => {
      const fichier = path.join(DOSSIER_MOTEUR, scenario.nom, "user_db", ".tool_categories_cache.json");
      reinitialiserRegistre({ cheminCache: fichier });
      installerManifesteMcp({ defaultOnCategories: () => [] });
      for (const etat of scenario.etapes) {
        const etape = etat.etape;
        if (etape !== "initial" && etape[0] === "ingest") {
          const retour = ingestTools(etape[1].map(fromVector), etape[2]);
          expect(retour, `${scenario.nom} › retour`).toEqual(
            decoder(adapt(scenario.nom, (etat.retour as { valeur: unknown }).valeur)),
          );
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
        verifier(
          adaptStep(scenario.nom, etat),
          fichier,
          `${scenario.nom} › ${JSON.stringify(etape).slice(0, 60)}`,
        );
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
