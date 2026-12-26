// SPDX-License-Identifier: MIT
/** apps/core/test/tools/catalogue.test.ts — catalogue d'un tour et exécution d'un appel MCP sur un faux pool (enregistrements). */
import { DOSSIER_MOTEUR } from "../moteur-environnement";

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { BUILTIN_SENTINEL, DelaiDepasse, McpFileSaturee, forgetManifest, PoolMcp } from "@elpis/mcp";
import type { McpConfig, OptionsAppel } from "@elpis/mcp";

import { inLanguage } from "../../src/language";
import { applyMemoryGate, collectMcpTools, expandBuiltinConfigs } from "../../src/tools/catalogue";
import type { OutilIntegre } from "../../src/tools/catalogue";
import { ingestTools, resetRegistry } from "../../src/tools/categories";
import { runMcpTool, maskAddress, TOOL_QUEUE_WAIT_S } from "../../src/tools/mcp/clients";

type Dict = Record<string, unknown>;

const V = JSON.parse(
  readFileSync(new URL("../vecteurs/outils-mcp.json", import.meta.url), "utf-8"),
) as Record<string, unknown>;
const MANIFESTES = V["manifestes"] as Record<string, Dict>;
const REPONSES = V["reponses"] as Record<string, Dict>;
const BUILTINS = V["builtins"] as Record<string, Dict>;
const DOSSIER = path.join(DOSSIER_MOTEUR, "catalogue");
mkdirSync(DOSSIER, { recursive: true });
const avantManifeste = process.env["APP_MCP_MANIFEST"];

afterAll(() => {
  if (avantManifeste === undefined) delete process.env["APP_MCP_MANIFEST"];
  else process.env["APP_MCP_MANIFEST"] = avantManifeste;
  forgetManifest();
  resetRegistry();
});

let mondes = 0;

/** `_monde` : manifeste écrit et relu, registre des catégories (cache disque neuf) ingéré depuis la liste donnée. */
function monde(manifeste: Dict, registre: unknown[]): void {
  const fichier = path.join(DOSSIER, "mcp.json");
  writeFileSync(fichier, JSON.stringify(manifeste));
  process.env["APP_MCP_MANIFEST"] = fichier;
  forgetManifest();
  resetRegistry({ cachePath: path.join(DOSSIER, `cache-${++mondes}.json`) });
  if (registre.length > 0) ingestTools(registre, "vecteurs");
}

function erreurDeServeur(message: string, nom = "Error"): Error {
  const e = new Error(message);
  e.name = nom;
  return e;
}

/** Faux pool : connexions servies par nom de config, appels enregistrés et levées à la demande. */
class FauxPool {
  appels: Dict[] = [];
  private readonly resultat: unknown;
  private readonly leve: string | null;

  constructor(resultat: unknown = null, leve: string | null = null) {
    this.resultat = resultat;
    this.leve = leve;
  }

  async getOrConnect(cfg: McpConfig): Promise<[unknown, Dict[]]> {
    const r = REPONSES[String(cfg["name"])];
    if (r === undefined) throw erreurDeServeur(`pas de réponse pour ${String(cfg["name"])}`);
    if ("erreur" in r) throw erreurDeServeur(r["erreur"] as string);
    if (r["annule"]) throw new DOMException("annulée", "AbortError");
    return [{}, (r["outils"] as Dict[]).map((t) => ({ ...t }))];
  }

  async callTool(cfg: McpConfig, nom: string, args: Dict, o: OptionsAppel): Promise<unknown> {
    this.appels.push({
      cfg,
      outil: nom,
      args,
      meta: o.meta,
      exec_timeout_s: o.execTimeoutS,
      queue_timeout_s: o.queueTimeoutS,
    });
    if (this.leve === "timeout") throw new DelaiDepasse();
    if (this.leve === "sature")
      throw new McpFileSaturee("tool queue saturated (> 120s): the call was not executed");
    if (this.leve === "runtime") throw erreurDeServeur("MCP connection failed 'x': boum");
    if (this.leve === "mcp") {
      const e = erreurDeServeur("MCP error -32602: Invalid params: champ 'path' manquant", "McpError");
      throw Object.assign(e, { code: -32602 });
    }
    if (this.leve === "groupe")
      throw new AggregateError([erreurDeServeur("champ x invalide", "ValueError"), erreurDeServeur("")], "g");
    return this.resultat;
  }
}

describe("développement de la sentinelle et porte de la mémoire", () => {
  it("_apply_memory_gate", () => {
    const categories: Record<string, string> = { read_file: "fs", memory: "x", notes: "memory", autre: "y" };
    for (const c of V["porte_memoire"] as Dict[])
      expect(
        applyMemoryGate(c["outils"] as { name: string }[], c["actif"] as boolean, (n) => categories[n] ?? ""),
        JSON.stringify(c),
      ).toEqual(c["out"]);
  });

  it("_expand_builtin_configs : une config par entrée intégrée, dédoublonnées, nom conservé pour une entrée seule", () => {
    for (const c of V["developpes"] as Dict[]) {
      monde(MANIFESTES[c["manifeste"] as string] as Dict, []);
      expect(expandBuiltinConfigs(c["configs"] as McpConfig[] | null), JSON.stringify(c)).toEqual(c["out"]);
    }
  });
});

describe("collecte des outils d'un tour", () => {
  for (const sc of V["collectes"] as Dict[]) {
    it(sc["nom"] as string, async () => {
      monde(
        MANIFESTES[sc["manifeste"] === "seul" ? "seul" : "plusieurs"] as Dict,
        sc["registre_vide"] ? [] : (V["registre"] as unknown[]),
      );
      const evenements: unknown[] = [];
      const integres: Record<string, OutilIntegre> | null = sc["builtins"]
        ? Object.fromEntries(
            Object.entries(BUILTINS).map(([k, v]) => [
              k,
              { definition: v["definition"] as Dict, handler: (a: Dict) => a },
            ]),
          )
        : null;
      let obtenu: Dict;
      try {
        const cat = await collectMcpTools(sc["configs"] as McpConfig[], integres, (e) => evenements.push(e), {
          memoryEnabled: (sc["memory_enabled"] as boolean | undefined) ?? true,
          denyToolNames: sc["deny"] ? (sc["deny"] as string[]) : null,
          allowedToolNames: sc["allowed"] ? new Set(sc["allowed"] as string[]) : null,
          readOnly: (sc["read_only"] as boolean | undefined) ?? false,
          pool: new FauxPool() as unknown as PoolMcp,
        });
        obtenu = {
          valeur: {
            tool_cfg_map: Object.fromEntries(cat.toolCfgMap),
            payload: cat.toolsPayload,
            builtins: [...cat.builtinHandlers.keys()],
            connectes: cat.connectedServerNames,
          },
        };
      } catch (e) {
        obtenu = { erreur: e instanceof Error ? e.message : String(e) };
      }
      expect(obtenu).toEqual(sc["out"]);
      expect(evenements).toEqual(sc["evenements"]);
    });
  }

  it("the built-in server goes by the name of the interface in a message to the person", async () => {
    monde(MANIFESTES["plusieurs"] as Dict, V["registre"] as unknown[]);
    const pool = new PoolMcp({ rejouable: () => true, parallelisme: () => 4, ttlOutilsS: () => 360 });
    const builtin = {
      type: "sse",
      name: "Local tools",
      command: BUILTIN_SENTINEL,
      url: "http://127.0.0.1:9",
    };
    const failure = (lang: string): Promise<string> =>
      inLanguage(lang, () => collectMcpTools([builtin], null, () => undefined, { pool })).then(
        () => "",
        (e: unknown) => String(e),
      );
    expect(await failure("fr")).toContain("serveurs MCP : Outils locaux.");
    expect(await failure("en")).toContain("Local tools");
    await pool.closeAll();
  });

  it("serveur stdio d'un compte : refus explicite rendu à l'utilisateur, jamais un abandon silencieux", async () => {
    monde(MANIFESTES["plusieurs"] as Dict, V["registre"] as unknown[]);
    const pool = new PoolMcp({ rejouable: () => true, parallelisme: () => 4, ttlOutilsS: () => 360 });
    const evenements: Dict[] = [];
    const perso = { type: "stdio", name: "perso", command: "npx mon-serveur" };
    await expect(collectMcpTools([perso], null, (e) => evenements.push(e), { pool })).rejects.toThrow(
      "Impossible de se connecter aux serveurs MCP : perso. Vérifiez la configuration dans Paramètres → MCP.",
    );
    expect(evenements).toEqual([
      {
        type: "warning",
        text: 'Serveur d\'outils « perso » injoignable — ses outils sont absents de ce tour. MCP server "perso" is a local command, which is not supported. Replace it with an HTTP (streamable) or SSE address.',
      },
    ]);
    const integres = {
      rag_search: {
        definition: { type: "function", function: { name: "rag_search" } },
        handler: (a: Dict) => a,
      },
    };
    const cat = await collectMcpTools([perso], integres, (e) => evenements.push(e), { pool });
    expect([...cat.builtinHandlers.keys()]).toEqual(["rag_search"]);
    expect(evenements).toHaveLength(2);
    await pool.closeAll();
  });

  it("serveur partagé injoignable : son adresse masquée dans l'avertissement (le journal la garde) ; un serveur perso la montre", async () => {
    monde(MANIFESTES["plusieurs"] as Dict, V["registre"] as unknown[]);
    const pool = {
      getOrConnect: (cfg: McpConfig) =>
        Promise.reject(
          erreurDeServeur(
            `MCP connection failed '${String(cfg["name"])}': MCP HTTP ${String(cfg["url"])} (intra.lan:9000, intra.lan)`,
          ),
        ),
    } as unknown as PoolMcp;
    const evenements: Dict[] = [];
    const partage = {
      id: "shared:3",
      name: "Intranet",
      type: "http",
      url: "http://jeton@intra.lan:9000/mcp?cle=1",
    };
    const perso = { id: "p1", name: "Perso", type: "http", url: "http://intra.lan:9000/mcp" };
    await expect(
      collectMcpTools([partage, perso], null, (e) => evenements.push(e), { pool }),
    ).rejects.toThrow("Impossible de se connecter aux serveurs MCP : Intranet, Perso.");
    const absents = "injoignable — ses outils sont absents de ce tour.";
    expect(evenements).toEqual([
      {
        type: "warning",
        text:
          `Serveur d'outils « Intranet » ${absents} MCP connection failed 'Intranet': MCP HTTP (address hidden) ` +
          "((address hidden), (address hidden))",
      },
      {
        type: "warning",
        text:
          `Serveur d'outils « Perso » ${absents} MCP connection failed 'Perso': MCP HTTP http://intra.lan:9000/mcp ` +
          "(intra.lan:9000, intra.lan)",
      },
    ]);
  });

  it("masquerAdresse : URL (avec ou sans identifiants), hôte:port, hôte borné ; rien sans URL", () => {
    const url = "https://u:mdp@Intra.LAN:8443/mcp?token=abc";
    expect(
      maskAddress(
        `a ${url} b https://intra.lan:8443/mcp?… c Intra.LAN:8443 d intra.lan. e intra.lanx f sous.intra.lan g`,
        url,
      ),
    ).toBe(
      "a (address hidden) b (address hidden) c (address hidden) d (address hidden). e intra.lanx f sous.intra.lan g",
    );
    expect(maskAddress("connect ECONNREFUSED 10.1.2.3:9000 ; 10.1.2.34", "http://10.1.2.3:9000/mcp")).toBe(
      "connect ECONNREFUSED (address hidden) ; 10.1.2.34",
    );
    expect(maskAddress("connect ECONNREFUSED ::1:9000", "http://[::1]:9000/mcp")).toBe(
      "connect ECONNREFUSED (address hidden):9000",
    );
    expect(maskAddress("rien à voir", "")).toBe("rien à voir");
    expect(maskAddress("rien à voir", null)).toBe("rien à voir");
    expect(maskAddress("", "http://x/mcp")).toBe("");
  });

  it("Stop du tour pendant les connexions : l'annulation traverse", async () => {
    monde(MANIFESTES["plusieurs"] as Dict, V["registre"] as unknown[]);
    const ctl = new AbortController();
    const pool = {
      getOrConnect: (_c: McpConfig, _r: unknown, o: { signal?: AbortSignal }) =>
        new Promise((_, rej) => o.signal?.addEventListener("abort", () => rej(o.signal?.reason))),
    } as unknown as PoolMcp;
    const p = collectMcpTools([{ name: "ext", type: "http", url: "u" }], null, null, {
      pool,
      signal: ctl.signal,
    });
    ctl.abort(new DOMException("Stop", "AbortError"));
    await expect(p).rejects.toThrow("Stop");
  });
});

describe("exécution d'un appel MCP rendue en JSON", () => {
  const cfg = { type: "stdio", name: "elpis-fs", command: "DEFAULT_LOCAL_PYTHON", manifest: "elpis-fs" };
  const carte = new Map<string, McpConfig>([
    ["read_file", cfg],
    ["write_file", cfg],
    ["execute_shell", cfg],
    ["vide", {}],
  ]);
  const meta = { username: "alice", user_id: "7", chat_id: "c1", call_id: "k", log_token: "r:k" };

  it("borne de file", () => {
    expect(TOOL_QUEUE_WAIT_S).toBe(120);
  });

  for (const sc of V["executions"] as Dict[]) {
    it(sc["nom"] as string, async () => {
      const pool = new FauxPool(sc["resultat"] ?? null, (sc["leve"] as string | undefined) ?? null);
      const json = await runMcpTool(
        carte,
        sc["outil"] as string,
        { p: "é" },
        {
          meta,
          timeoutS: sc["delai"] as number,
          pool: pool as unknown as PoolMcp,
        },
      );
      expect(json).toBe(sc["json"]);
      expect(pool.appels).toEqual(sc["appels"]);
    });
  }

  it("seule l'annulation de l'appelant traverse (jamais rendue en erreur d'outil)", async () => {
    const ctl = new AbortController();
    const raison = new DOMException("Stop", "AbortError");
    const pool = {
      callTool: () => {
        ctl.abort(raison);
        return Promise.reject(raison);
      },
    } as unknown as PoolMcp;
    await expect(runMcpTool(carte, "read_file", {}, { timeoutS: 1, pool, signal: ctl.signal })).rejects.toBe(
      raison,
    );
    const interne = {
      callTool: () => Promise.reject(new DOMException("interne", "AbortError")),
    } as unknown as PoolMcp;
    expect(await runMcpTool(carte, "read_file", {}, { timeoutS: 1, pool: interne })).toBe(
      '{"error":"interne"}',
    );
  });

  it("outil absent du manifeste (inconnu, désactivé ou jamais offert à un sous-agent) : refus anglais avec la marche à suivre", async () => {
    const r = JSON.parse(await runMcpTool(new Map(), "git_submit", {}, { timeoutS: 1 })) as Dict;
    expect(r).toMatchObject({ ok: false, error: "tool_not_available" });
    expect(String(r["message"])).toContain("git_submit is not available in this run");
    expect(String(r["fix"])).toContain("'Left open'");
  });
});
