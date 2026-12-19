// SPDX-License-Identifier: MIT
/** packages/mcp/test/manifeste.test.ts — mcp.json : substitutions, entrées, schéma et scénarios complets rejoués sur les vecteurs enregistrés. */
import "./environnement";

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from "vitest";

import { config, surchargerConfig } from "@elpis/config";
import type { Reglages } from "@elpis/config";

import {
  builtinClientCfg,
  builtinClientCfgs,
  exportServers,
  normalizeEntry,
  oublierManifeste,
  reglerEnvironnementManifeste,
  reload,
  resolveExternalCfg,
  serviceUpstream,
  stdioHostEnv,
  stripMcpPath,
  substitute,
} from "../src";
import type { Manifest, ServerEntry } from "../src";
import { capturerJournal, lireVecteurs } from "./aides";

type Dict = Record<string, unknown>;
type Issue = { valeur: unknown } | { erreur: string };

const NODE = "/usr/bin/node-elpis";

const V = lireVecteurs<Dict>("mcp-manifeste");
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

function appel(racine: string, f: () => unknown): Issue {
  try {
    return { valeur: sansRacine(f(), racine) };
  } catch (e) {
    return { erreur: e instanceof Error ? e.constructor.name : typeof e };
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

/** A recorded key `"null"` stands for the absent host name. */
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
      expect(sansRacine(out, racine), JSON.stringify(c["valeur"])).toEqual(c["out"]);
      expect(avert, JSON.stringify(c["valeur"])).toEqual(c["warnings"]);
    }
  });

  it("a relative ${file:…} starts from the data folder, ${root} stays the code folder", () => {
    writeFileSync(path.join(config.DATA_DIR, "token"), "service-token\n");
    onTestFinished(reglerEnvironnementManifeste({ racine: null }));
    expect(substitute({ token: "${file:token}", deep: ["${file:token}"], root: "${root}" })).toEqual({
      token: "service-token",
      deep: ["service-token"],
      root: config.PROJECT_ROOT,
    });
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
      expect(out, c["nom"] as string).toEqual(c["out"]);
      expect(avert, c["nom"] as string).toEqual(c["warnings"]);
    }
  });
});

describe("host started over stdio by another application", () => {
  it("receives the data folder, except when it is the code folder", () => {
    expect(stdioHostEnv()).toEqual({ LOCAL_MCP_TRANSPORT: "stdio", ELPIS_DATA_DIR: config.DATA_DIR });
    onTestFinished(surchargerConfig({ DATA_DIR: config.PROJECT_ROOT }));
    expect(stdioHostEnv()).toEqual({ LOCAL_MCP_TRANSPORT: "stdio" });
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
      // Recorded on an instance whose data is in the code folder.
      const restaurerConfig = surchargerConfig({
        ...(sc["reglages"] as Partial<Reglages>),
        DATA_DIR: config.PROJECT_ROOT,
      });
      const restaurer = reglerEnvironnementManifeste({ racine, python: V["python"] as string, node: NODE });
      oublierManifeste();
      journal.length = 0;
      try {
        const attendu = sc["out"] as Issue;
        let obtenu: Issue;
        try {
          obtenu = {
            valeur: scenario(reload(), racine, "valeur" in attendu ? (attendu.valeur as Dict) : {}),
          };
        } catch (e) {
          if (sc["nom"] === "fichier_liste")
            expect((e as Error).message).toBe("the manifest must hold an object, got a list");
          obtenu = { erreur: e instanceof Error ? e.constructor.name : typeof e };
        }
        if (sc["nom"] === "fichier_json_casse" && "valeur" in obtenu && "valeur" in attendu) {
          // The wording of a parse error depends on the Node version: only what precedes the detail is compared.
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
