// SPDX-License-Identifier: MIT
/** packages/mcp/test/manifeste.test.ts — mcp.json : substitutions, entrées, schéma et scénarios complets rejoués sur les vecteurs Python. */
import "./environnement";

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ErreurPython } from "@elpis/common";
import { surchargerConfig } from "@elpis/config";
import type { Reglages } from "@elpis/config";

import {
  builtinClientCfg,
  APP_FAMILIES,
  builtinClientCfgs,
  exportServers,
  normalizeEntry,
  oublierManifeste,
  parseFamilies,
  reglerEnvironnementManifeste,
  reload,
  resolveExternalCfg,
  serviceUpstream,
  stripMcpPath,
  substitute,
} from "../src";
import type { Manifest, ServerEntry } from "../src";
import { capturerJournal, lireVecteurs } from "./aides";

type Dict = Record<string, unknown>;
type Issue = { valeur: unknown } | { erreur: string };

const NODE = "/usr/bin/node-elpis";

/** Écart voulu (elpis-tools retiré) : manifeste synthétisé, repli stdio sur `main.mjs --stdio` de l'hôte et familles du compte signalées. */
function sansElpisTools(v: unknown, familles: readonly string[]): unknown {
  if (Array.isArray(v)) return v.map((x) => sansElpisTools(x, familles));
  if (typeof v !== "object" || v === null) return v;
  const d = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, sansElpisTools(x, familles)])) as Dict;
  const args = d["args"];
  if (Array.isArray(args) && args.length === 1 && args[0] === "<RACINE>/server/local_mcp_server.py")
    return {
      ...d,
      command: NODE,
      args: ["<RACINE>/apps/toolhost/dist/main.mjs", "--stdio", "--families", familles.join(",")],
    };
  const compte = familles.filter((f) => (APP_FAMILIES as readonly string[]).includes(f));
  if (d["source"] === "synthesized" && Array.isArray(d["warnings"]) && compte.length > 0)
    return {
      ...d,
      warnings: [
        ...(d["warnings"] as unknown[]),
        `sans mcp.json, l'hôte d'outils ne sert plus les familles du compte (${compte.join(", ")}) : ./elpis configure écrit mcp.json, qui les fait servir par main`,
      ],
    };
  return d;
}
/** The family names of the warnings are spelled as JSON (the vector holds Python reprs). */
const FAMILY_WARNING = /(famille d'outils inconnue ignorée : |aucune famille connue dans )'([^'"\\]*)'/gu;
function jsonFamilyNames(v: unknown): unknown {
  if (typeof v === "string") return v.replace(FAMILY_WARNING, '$1"$2"');
  if (Array.isArray(v)) return v.map(jsonFamilyNames);
  if (typeof v === "object" && v !== null)
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, jsonFamilyNames(x)]));
  return v;
}

/** Écart B2-06 : repli stdio dérivé = `main.mjs --stdio` de l'hôte TS, plus `python -m toolhost --stdio`. */
function replisDeLHote(v: unknown, python: unknown): unknown {
  if (Array.isArray(v)) return v.map((x) => replisDeLHote(x, python));
  if (typeof v !== "object" || v === null) return v;
  const d = v as Dict;
  const a = d["args"];
  if (d["command"] === python && Array.isArray(a) && a.slice(0, 3).join(" ") === "-m toolhost --stdio")
    return { ...d, command: NODE, args: ["<RACINE>/apps/toolhost/dist/main.mjs", ...a.slice(2)] };
  const out: Dict = {};
  for (const [k, x] of Object.entries(d))
    Object.defineProperty(out, k, { value: replisDeLHote(x, python), enumerable: true, writable: true });
  return out;
}
const BRUT = lireVecteurs<Dict>("mcp-manifeste");
const V = replisDeLHote(BRUT, BRUT["python"]) as Dict;
const ENV_MCP = [
  "LOCAL_MCP_URL",
  "LOCAL_MCP_TOKEN",
  "LOCAL_MCP_TOOL_FAMILIES",
  "LOCAL_MCP_OPENCODE_FAMILIES",
  "LOCAL_MCP_OPENCODE_EXCLUDE_FAMILIES",
  "APP_MCP_MANIFEST",
  "VEC_JETON",
  "VEC_VIDE",
];
const FAMILLES = [
  "fs",
  "shell",
  "git",
  "chart",
  "office",
  "memory",
  "skill",
  "skill_run",
  "todo",
  "browser",
  "desktop",
  "inconnue",
  "",
  " GIT ",
];
const journal = capturerJournal();

/** Racine temporaire : schéma sous `docs/schemas/`, puis les fichiers donnés. */
function racineTemporaire(fichiers: Record<string, string>): string {
  const racine = mkdtempSync(path.join(tmpdir(), "elpis-vec-mcp-"));
  for (const [rel, contenu] of Object.entries(fichiers)) {
    const p = path.join(racine, rel);
    mkdirSync(path.dirname(p), { recursive: true });
    writeFileSync(p, contenu, "utf-8");
  }
  return racine;
}

/** Valeurs (pas les clés) où la racine temporaire devient `<RACINE>`, comme `_json(v, racine)`. */
function sansRacine(v: unknown, racine: string): unknown {
  if (typeof v === "string") return v.replaceAll(racine, "<RACINE>");
  if (Array.isArray(v)) return v.map((x) => sansRacine(x, racine));
  if (v instanceof Set) return [...(v as Set<unknown>)].map((x) => sansRacine(x, racine)).sort();
  if (typeof v === "object" && v !== null) {
    const out: Dict = {};
    for (const [k, x] of Object.entries(v))
      Object.defineProperty(out, k, {
        value: sansRacine(x, racine),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    return out;
  }
  return v;
}

/** Classe Python de l'erreur : `RangeError` d'`urlsplit` = `ValueError` (convention de @elpis/common). */
function classePy(e: unknown): string {
  if (e instanceof ErreurPython) return e.type;
  if (e instanceof RangeError) return "ValueError";
  return e instanceof Error ? e.name : typeof e;
}

function appel(racine: string, f: () => unknown): Issue {
  try {
    return { valeur: sansRacine(f(), racine) };
  } catch (e) {
    return { erreur: classePy(e) };
  }
}

function vueEntree(e: ServerEntry | null, racine: string): unknown {
  if (e === null) return null;
  const champs = [
    "name",
    "type",
    "url",
    "headers",
    "command",
    "args",
    "env",
    "description",
    "enabled",
    "role",
    "identity",
    "families",
    "default_on",
    "default_on_self",
    "sandbox",
    "host",
    "fallback",
    "serve",
    "prompt_fragments",
  ] as const;
  const out: Dict = {};
  for (const c of champs) out[c] = e[c];
  return sansRacine({ ...out, is_builtin: e.isBuiltin, is_network: e.isNetwork, token: e.token }, racine);
}

/** Clé JSON d'un dict Python : `None` sérialisé en `"null"`. */
function cle(k: string): string | null {
  return k === "null" ? null : k;
}

function scenario(m: Manifest, racine: string, attendu: Dict): Dict {
  const noms = [...m.servers.keys()];
  const pub = m.toPublicDict();
  pub["loaded_at"] = 0;
  const parNom = <T>(f: (e: ServerEntry) => T): Dict =>
    Object.fromEntries(noms.map((n) => [n, f(m.servers.get(n) as ServerEntry)]));
  const base = appel(racine, () => m.hostBaseUrl());
  const exports: Dict[] = [];
  for (const portee of ["toolhost", "all"])
    for (const transport of ["http", "sse", "stdio", "streamable-http", " REMOTE ", "", "foo"])
      for (const [jeton, prefixe] of [
        ["", ""],
        ["tk", "elpis-"],
      ] as const)
        exports.push({
          portee,
          transport,
          jeton,
          prefixe,
          out: appel(racine, () =>
            exportServers(portee === "all" ? m.builtins() : m.toolhosts(), {
              baseUrl: portee === "toolhost" && "valeur" in base ? (base.valeur as string) : "",
              transport,
              token: jeton,
              prefix: prefixe,
            }),
          ),
        });
  return {
    public: sansRacine(pub, racine),
    entrees: parNom((e) => vueEntree(e, racine)),
    client_cfg: parNom((e) => sansRacine([e.clientCfg(null), e.clientCfg(["fs"])], racine)),
    endpoints: parNom((e) => [
      appel(racine, () => e.endpoints()),
      appel(racine, () => e.endpoints("http://b:1/")),
    ]),
    toolhost: m.toolhost()?.name ?? null,
    toolhosts: m.toolhosts(false).map((e) => e.name),
    toolhosts_actifs: m.toolhosts().map((e) => e.name),
    apps: m.apps().map((e) => e.name),
    builtins: m.builtins(false).map((e) => e.name),
    externals: m.externals(false).map((e) => e.name),
    families: m.families(),
    toolhost_families: m.toolhostFamilies(),
    default_on_categories: [...m.defaultOnCategories()].sort(),
    default_on_externals: m.defaultOnExternals(),
    hotes: Object.fromEntries(
      Object.keys(attendu["hotes"] as Dict).map((k) => [
        k,
        {
          host: sansRacine(m.host(cle(k)), racine),
          base: appel(racine, () => m.hostBaseUrl(cle(k))),
          mcp: appel(racine, () => m.mcpBaseUrl(cle(k))),
          jeton: m.hostToken(cle(k)),
        },
      ]),
    ),
    entry_for_family: Object.fromEntries(FAMILLES.map((f) => [f, m.entryForFamily(f)?.name ?? null])),
    get: Object.fromEntries(Object.keys(attendu["get"] as Dict).map((k) => [k, m.get(cle(k))?.name ?? null])),
    builtin_client_cfg: sansRacine(
      [builtinClientCfg(null), builtinClientCfg(["fs", "git"], "Outils Locaux")],
      racine,
    ),
    builtin_client_cfgs: sansRacine([builtinClientCfgs(null), builtinClientCfgs(["git"])], racine),
    resolve_external_cfg: Object.fromEntries(
      [...noms, "absent"].map((n) => [n, sansRacine(resolveExternalCfg(n), racine)]),
    ),
    service_upstream: appel(racine, () => serviceUpstream()),
    export: exports,
  };
}

/** Entry rows the manifest schema lot changes on purpose (vector data untouched): refused entries, or the same entry with the schema's warning. */
const ENTRY_LOT: Record<string, { refused?: true; warnings: string[] }> = {
  cmd: {
    refused: true,
    warnings: [
      "cmd : entry skipped — cmd/args/3 : expected text or a number; cmd/args/4 : expected text or a number; cmd/args/5 : expected text or a number",
    ],
  },
  "args-texte": {
    refused: true,
    warnings: [
      "args-texte : entry skipped — args-texte/args : Invalid input: expected array, received string",
    ],
  },
  "args-int": {
    refused: true,
    warnings: ["args-int : entry skipped — args-int/args : Invalid input: expected array, received number"],
  },
  "type-alias": { warnings: ["type-alias/type : read in lower case"] },
  "type-inconnu": {
    warnings: [
      'type-inconnu/type : ignored (Invalid option: expected one of "http"|"streamable-http"|"streamable_http"|"streamablehttp"|"sse"|"stdio"|"inprocess"|"in-process"|"remote"|"local")',
    ],
  },
  "role-inconnu": {
    warnings: [
      "role-inconnu/x-elpis/role : read in lower case",
      'role-inconnu/x-elpis/role : ignored (Invalid option: expected one of "toolhost"|"app"|"external")',
    ],
  },
  "role-maj": { warnings: ["role-maj/x-elpis/role : read in lower case"] },
  identite: {
    warnings: [
      "identite/x-elpis/identity : read in lower case",
      "identite : identity=meta refusée pour un serveur externe → token",
    ],
  },
  "identite-inconnue": {
    warnings: [
      'identite-inconnue/x-elpis/identity : ignored (Invalid option: expected one of "meta"|"token")',
    ],
  },
  "familles-nombre": { warnings: ["familles-nombre/x-elpis/families : ignored (Invalid input)"] },
  "familles-dict": { warnings: ["familles-dict/x-elpis/families : ignored (Invalid input)"] },
  "repli-sans-cmd": { warnings: ["repli-sans-cmd/x-elpis/fallback : ignored (Invalid input)"] },
  "repli-texte": { warnings: ["repli-texte/x-elpis/fallback : ignored (Invalid input)"] },
  divers: {
    refused: true,
    warnings: [
      "divers/headers/1 : pair ignored (expected a text name and a text, number or empty value)",
      "divers/headers : pair list read as a table",
      "divers : entry skipped — divers/env/L : Invalid input; divers/enabled : Invalid input: expected boolean, received number",
    ],
  },
  "xelpis-pas-dict": {
    refused: true,
    warnings: [
      "xelpis-pas-dict : entry skipped — xelpis-pas-dict/x-elpis : Invalid input: expected object, received array",
    ],
  },
};

/** Scenario rows the manifest schema lot changes on purpose (vector data untouched): each patches what the vector expects. */
function setMessages(v: Dict, warnings: string[], errors: string[]): void {
  const pub = v["public"] as Dict;
  pub["warnings"] = warnings;
  pub["errors"] = errors;
}
function withoutServePort(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(withoutServePort);
  if (typeof v !== "object" || v === null) return v;
  return Object.fromEntries(
    Object.entries(v).map(([k, x]) => [
      k,
      k === "serve" && JSON.stringify(x) === '{"port":70000}' ? {} : withoutServePort(x),
    ]),
  );
}
const SCHEMA_LOT: Record<string, (v: Dict) => Dict> = {
  sans_fichier_sse_extras: (v) => {
    const pub = v["public"] as Dict;
    pub["warnings"] = [
      ...(pub["warnings"] as string[]),
      "mcp.local_servers/casse : ignored (not an object)",
      "meteo : unknown key ignored (expose_opencode)",
    ];
    return v;
  },
  fichier_monolithique: (v) => {
    setMessages(
      v,
      [
        "local/env : pair list read as a table",
        'remote/x-elpis/role : ignored (Invalid option: expected one of "toolhost"|"app"|"external")',
        "remote : identity=meta refusée pour un serveur externe → token",
        "casse : entrée ignorée (pas un objet)",
      ],
      [],
    );
    return v;
  },
  fichier_invalide_schema: (v) => {
    const out = withoutServePort(v) as Dict;
    setMessages(
      out,
      [
        'x/type : ignored (Invalid option: expected one of "http"|"streamable-http"|"streamable_http"|"streamablehttp"|"sse"|"stdio"|"inprocess"|"in-process"|"remote"|"local")',
        "x/x-elpis/fallback : ignored (Invalid input)",
        "x/x-elpis : unknown key ignored (extra)",
        'x : famille d\'outils inconnue ignorée : "nope"',
        "mcpServers/nom invalide ! : name outside the published pattern",
        "toolHosts/m/serve/port : ignored (Too big: expected number to be <=65535)",
      ],
      [],
    );
    return out;
  },
  fichier_servers_vscode: (v) => {
    const pub = v["public"] as Dict;
    setMessages(
      v,
      [...(pub["warnings"] as string[]), "version : whole number written as text, read as a number"],
      [],
    );
    return v;
  },
  fichier_les_deux_cles: (v) => {
    setMessages(v, [], ["(racine) : mcpServers and servers are both present, servers is ignored"]);
    return v;
  },
};

let restaurerRacine: () => void = () => undefined;
afterAll(() => restaurerRacine());

describe("fonctions isolées", () => {
  let racine = "";
  beforeAll(() => {
    racine = racineTemporaire(V["fichiers_subst"] as Record<string, string>);
    writeFileSync(path.join(racine, "latin1.txt"), Buffer.from("café", "latin1"));
    restaurerRacine = reglerEnvironnementManifeste({ racine, python: V["python"] as string, node: NODE });
    process.env["VEC_JETON"] = "jeton-env";
    process.env["VEC_VIDE"] = "";
    delete process.env["VEC_ABSENTE"];
  });
  afterAll(() => {
    delete process.env["VEC_JETON"];
    delete process.env["VEC_VIDE"];
    rmSync(racine, { recursive: true, force: true });
  });

  it("substitutions ${env|file|python|root} et avertissements", () => {
    const cas = V["substitutions"] as Dict[];
    expect(cas.length).toBe(29);
    for (const c of cas) {
      const avert: string[] = [];
      const out = substitute(c["valeur"], { root: racine, warnings: avert });
      // Retired case: Python keeps a leading BOM of a `${file:…}` value, `trim()` drops it (better: a BOM is no part of a secret).
      const voulu = c["valeur"] === "${file:bom.txt}" ? String(c["out"]).replace(/^\uFEFF/, "") : c["out"];
      expect(sansRacine(out, racine), JSON.stringify(c["valeur"])).toEqual(voulu);
      expect(avert, JSON.stringify(c["valeur"])).toEqual(c["warnings"]);
    }
  });

  it("_strip_mcp_path", () => {
    for (const c of V["strip_mcp_path"] as Dict[])
      expect(
        appel(racine, () => stripMcpPath(c["url"] as string | null)),
        String(c["url"]),
      ).toEqual(c["out"]);
  });

  it("normalize_entry : entrée, rôle, familles, repli et avertissements", () => {
    const cas = V["entrees"] as Dict[];
    expect(cas.length).toBe(39);
    for (const c of cas) {
      const avert: string[] = [];
      const out = appel(racine, () => vueEntree(normalizeEntry(c["nom"] as string, c["raw"], avert), racine));
      const lot = ENTRY_LOT[c["nom"] as string];
      expect(out, c["nom"] as string).toEqual(lot?.refused ? { valeur: null } : c["out"]);
      expect(avert, c["nom"] as string).toEqual(lot ? lot.warnings : jsonFamilyNames(c["warnings"]));
    }
  });
});

describe("scénarios complets", () => {
  for (const sc of V["scenarios"] as Dict[]) {
    it(sc["nom"] as string, () => {
      const racine = racineTemporaire(sc["fichiers"] as Record<string, string>);
      const avantEnv = Object.fromEntries(ENV_MCP.map((k) => [k, process.env[k]]));
      for (const k of ENV_MCP) delete process.env[k];
      Object.assign(process.env, sc["env"] as Dict);
      process.env["APP_MCP_MANIFEST"] = path.join(racine, "mcp.json");
      const restaurerConfig = surchargerConfig(sc["reglages"] as Partial<Reglages>);
      const restaurer = reglerEnvironnementManifeste({ racine, python: V["python"] as string, node: NODE });
      oublierManifeste();
      journal.length = 0;
      try {
        const brut = String((sc["reglages"] as Dict | null)?.["LOCAL_MCP_TOOL_FAMILIES"] ?? "") || "all";
        const attendu = jsonFamilyNames(
          sansElpisTools(
            sc["out"],
            parseFamilies(brut, () => undefined),
          ),
        ) as Issue;
        const patch = SCHEMA_LOT[sc["nom"] as string];
        if (patch !== undefined && "valeur" in attendu) attendu.valeur = patch(attendu.valeur as Dict);
        let obtenu: Issue;
        try {
          obtenu = {
            valeur: scenario(reload(), racine, "valeur" in attendu ? (attendu.valeur as Dict) : {}),
          };
        } catch (e) {
          if (sc["nom"] === "fichier_liste") {
            // The vector records Python's AttributeError; the code raises a plain Error with a sentence.
            expect((e as Error).message).toBe("the manifest must hold an object, got a list");
            obtenu = { erreur: "AttributeError" };
          } else obtenu = { erreur: classePy(e) };
        }
        if (sc["nom"] === "fichier_json_casse" && "valeur" in obtenu && "valeur" in attendu) {
          const pub = (obtenu.valeur as Dict)["public"] as Dict;
          const errAttendues = ((attendu.valeur as Dict)["public"] as Dict)["errors"] as string[];
          expect((pub["errors"] as string[]).map((e) => e.split(" : ")[0])).toEqual(
            errAttendues.map((e) => e.split(" : ")[0]),
          );
          pub["errors"] = errAttendues;
        }
        expect(obtenu).toEqual(attendu);
      } finally {
        restaurer();
        restaurerConfig();
        for (const k of ENV_MCP) delete process.env[k];
        for (const [k, v] of Object.entries(avantEnv)) if (v !== undefined) process.env[k] = v;
        oublierManifeste();
        rmSync(racine, { recursive: true, force: true });
      }
    });
  }

  it("ancien mcp.json aux blocs `x-elpis.opencode` : valide pour le schéma livré, blocs ignorés au chargement", () => {
    const racine = mkdtempSync(path.join(tmpdir(), "elpis-mcp-ancien-"));
    const ancien = { families: ["git", "browser"], prefix: "elpis", publish: true };
    writeFileSync(
      path.join(racine, "mcp.json"),
      JSON.stringify({
        mcpServers: {
          "elpis-git": {
            type: "http",
            url: "http://127.0.0.1:8765/mcp/git",
            "x-elpis": { role: "toolhost", identity: "meta", families: ["git"], opencode: ancien },
          },
          externe: { type: "http", url: "http://10.0.0.7/mcp", "x-elpis": { opencode: ancien } },
        },
      }),
    );
    process.env["APP_MCP_MANIFEST"] = path.join(racine, "mcp.json");
    const restaurer = reglerEnvironnementManifeste({ racine, node: NODE });
    oublierManifeste();
    try {
      const m = reload();
      expect([m.source, m.errors]).toEqual(["file", []]);
      const pub = m.toPublicDict();
      expect((pub["servers"] as Dict[]).map((e) => [e["name"], e["role"], e["families"]])).toEqual([
        ["elpis-git", "toolhost", ["git"]],
        ["externe", "external", []],
      ]);
      expect(JSON.stringify(pub)).not.toContain("opencode");
    } finally {
      restaurer();
      delete process.env["APP_MCP_MANIFEST"];
      oublierManifeste();
      rmSync(racine, { recursive: true, force: true });
    }
  });

  it("une entrée app sans URL est signalée au chargement comme servie en processus", () => {
    const racine = racineTemporaire({
      "mcp.json": JSON.stringify({
        mcpServers: { memoire: { "x-elpis": { role: "app", families: ["memory"] } } },
      }),
    });
    process.env["APP_MCP_MANIFEST"] = path.join(racine, "mcp.json");
    const restaurer = reglerEnvironnementManifeste({ racine });
    journal.length = 0;
    try {
      reload();
      expect(journal.filter((l) => l.niveau === "info").map((l) => l.message)).toContainEqual(
        "memoire : entrée role=app sans url — familles memory servies en processus par le core",
      );
    } finally {
      restaurer();
      delete process.env["APP_MCP_MANIFEST"];
      oublierManifeste();
      rmSync(racine, { recursive: true, force: true });
    }
  });
});
