// SPDX-License-Identifier: MIT
/** apps/core/test/mcp/chart-pont.test.ts — famille chart servie en processus : entrée `inprocess` du manifeste (client du pool), pont `/api/mcp-bridge/chart` (rien sans la famille, 401 sans jeton valide), façade OpenAPI qui ne l'expose pas, retour arrière par le manifeste. */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createUser, dependancesParDefaut } from "@elpis/auth";
import type { DependancesOAuth } from "@elpis/auth";
import { configView, invalidateConfigCache, overrideConfig } from "@elpis/config";
import { initDb } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { load, forgetManifest } from "@elpis/mcp";
import { tokenDigest } from "@elpis/security";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { reinitialiserRefus } from "../../src/charts/moteur/index";
import { inLanguage } from "../../src/language";
import { creerFamilleOpenapi } from "../../src/tools/routes-openapi";
import { creerPontMcp } from "../../src/relay/routes";
import { clearCache } from "../../src/tools/openapi";
import { resolveMcpClient } from "../../src/tools/mcp/clients";
import {
  creerServeurEnProcessus,
  enregistrerFamillesEnProcessus,
  oublierServeurEnProcessus,
  serviceEnProcessus,
} from "../../src/tools/mcp/en-processus";
import { familleChart } from "../../src/tools/mcp/famille-chart";
import { appTest, journalMuet } from "../aides";

type Dict = Record<string, unknown>;

const FS = "ept_" + "f".repeat(40);
const J = { "content-type": "application/json", accept: "application/json, text/event-stream" };
const INIT = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } },
};
const VENTES = [
  { m: "a", v: 1 },
  { m: "b", v: 2 },
];

function messages(texte: string): Dict[] {
  return texte
    .split("\r\n\r\n")
    .filter((b) => b.startsWith("event: message"))
    .map((b) => JSON.parse(b.split("\r\ndata: ")[1] ?? "null") as Dict);
}

describe("famille chart servie en processus", () => {
  let t: BaseDeTest;
  let app: FastifyInstance;
  let dossier: string;
  let restaurer: () => void;
  let base = "";

  const fichiers = (compte: string): string[] => {
    const d = join(dossier, "cache", compte);
    return existsSync(d) ? readdirSync(d).sort() : [];
  };

  beforeAll(async () => {
    t = ouvrirBaseDeTest("sqlite");
    await initDb(t.base);
    await createUser(t.base, "alice", "mdp-alice", { isAdmin: 1 });
    await createUser(t.base, "bob", "mdp-bob");
    await t.base.run(
      "INSERT INTO tool_tokens(user_id, kind, name, token_hash, hint, families, created_at) VALUES(?,?,?,?,?,?,?)",
      [1, "tools", "tools", tokenDigest(FS), FS.slice(-4), "fs", Date.now() / 1000],
    );
    dossier = mkdtempSync(join(tmpdir(), "elpis-chart-pont-"));
    writeFileSync(
      join(dossier, "config.json"),
      JSON.stringify({ mcp: { tokens: { tools_families: "fs" } } }),
    );
    writeFileSync(
      join(dossier, "mcp.json"),
      JSON.stringify({
        version: 1,
        mcpServers: { "elpis-chart": { "x-elpis": { role: "app", families: ["chart"] } } },
      }),
    );
    restaurer = overrideConfig({ CONFIG_JSON_PATH: join(dossier, "config.json") });
    invalidateConfigCache();
    vi.stubEnv("APP_MCP_MANIFEST", join(dossier, "mcp.json"));
    vi.stubEnv("CHART_CACHE_DIR", join(dossier, "cache"));
    forgetManifest();
    reinitialiserRefus();
    creerServeurEnProcessus({ limiteDebit: null, limiteConcurrence: null });
    expect(enregistrerFamillesEnProcessus([familleChart()])).toEqual(["chart"]);
    expect(enregistrerFamillesEnProcessus([familleChart()])).toEqual([]);
    const jetons = dependancesParDefaut(t.base);
    const oauth: DependancesOAuth = { base: t.base, config: () => configView() };
    const pont = creerPontMcp({
      jetons,
      oauth,
      journal: journalMuet,
      reverificationMs: 50,
      enProcessus: () => serviceEnProcessus(),
    });
    const openapi = creerFamilleOpenapi({ jetons, journal: journalMuet });
    app = await appTest({ familles: [pont.famille, openapi], extensions: [pont.extension] });
    await app.listen({ port: 0, host: "127.0.0.1" });
    base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    try {
      await serviceEnProcessus()?.fermer();
      app?.server.closeAllConnections();
      await app?.close();
    } finally {
      oublierServeurEnProcessus();
      vi.unstubAllEnvs();
      forgetManifest();
      restaurer?.();
      invalidateConfigCache();
      await t?.fermer();
      if (dossier) rmSync(dossier, { recursive: true, force: true });
    }
  });

  async function poster(chemin: string, entetes: Record<string, string>, corps: unknown) {
    const r = await fetch(base + chemin, {
      method: "POST",
      headers: { ...J, ...entetes },
      body: JSON.stringify(corps),
    });
    return { statut: r.status, entetes: r.headers, texte: await r.text() };
  }

  async function session(jeton: string, famille = "chart"): Promise<Record<string, string>> {
    const chemin = `/api/mcp-bridge/${famille}`;
    const init = await poster(chemin, { authorization: `Bearer ${jeton}` }, INIT);
    expect(init.statut, init.texte).toBe(200);
    const S = {
      authorization: `Bearer ${jeton}`,
      "mcp-session-id": init.entetes.get("mcp-session-id") ?? "",
    };
    expect((await poster(chemin, S, { jsonrpc: "2.0", method: "notifications/initialized" })).statut).toBe(
      202,
    );
    return S;
  }

  async function requete(
    S: Record<string, string>,
    id: number,
    method: string,
    params?: Dict,
  ): Promise<Dict> {
    const r = await poster("/api/mcp-bridge/chart", S, {
      jsonrpc: "2.0",
      id,
      method,
      ...(params ? { params } : {}),
    });
    return messages(r.texte)[0] ?? {};
  }

  it("entrée role=app sans url → client du pool en mémoire : 30 outils chart_*, appel avec l'identité de _meta, fichier dans le dossier du compte", async () => {
    const entree = load().get("elpis-chart");
    expect(entree?.type).toBe("inprocess");
    const client = resolveMcpClient(entree?.clientCfg() ?? {});
    expect(client?.constructor.name).toBe("McpInProcessClient");
    if (client === null) return;
    const signal = new AbortController().signal;
    await client.connecter(signal);
    try {
      const outils = await client.listerOutils(signal);
      expect(outils).toHaveLength(30);
      expect(outils.every((o) => String(o["name"]).startsWith("chart_"))).toBe(true);
      const r = (await client.appelerOutil(
        "chart_bar",
        { data: VENTES, title: "T" },
        { meta: { username: "alice", chat_id: "c1" }, signal },
      )) as Dict;
      expect((r["structuredContent"] as Dict)["result"]).toMatchObject({
        ok: true,
        chart_id: "44c792ed8005",
      });
      expect(fichiers("alice")).toEqual(["44c792ed8005.json"]);
      const refus = (await client.appelerOutil(
        "chart_table",
        { data: [{}] },
        { meta: { username: "alice" }, signal },
      )) as Dict;
      expect(refus["isError"]).toBe(true);
    } finally {
      await client.fermer();
    }
  });

  it("the texts of a chart are in the language of the turn that asks for it", async () => {
    const client = resolveMcpClient(load().get("elpis-chart")?.clientCfg() ?? {});
    if (client === null) throw new Error("no in-process client");
    const signal = new AbortController().signal;
    await client.connecter(signal);
    try {
      const drawn: string[] = [];
      for (const language of ["fr", "en"]) {
        const before = fichiers("bob");
        await inLanguage(language, () =>
          client.appelerOutil(
            "chart_histogram",
            { data: [1, 2, 2, 3, 3, 3, 4].map((v) => ({ v })), title: language },
            { meta: { username: "bob" }, signal },
          ),
        );
        const added = fichiers("bob").filter((name) => !before.includes(name));
        drawn.push(added.map((name) => readFileSync(join(dossier, "cache", "bob", name), "utf-8")).join());
      }
      expect(drawn[0]).toContain('"effectif"');
      expect(drawn[1]).toContain('"count"');
      expect(drawn[1]).not.toContain("effectif");
    } finally {
      await client.fermer();
    }
  });

  it("pont : un jeton d'outils sans la famille chart ne voit aucun outil et ne peut pas appeler chart_bar ; jeton absent ou inconnu → 401", async () => {
    const S = await session(FS);
    expect(((await requete(S, 2, "tools/list"))["result"] as Dict)["tools"]).toEqual([]);
    const appel = await requete(S, 3, "tools/call", { name: "chart_bar", arguments: { data: VENTES } });
    expect(appel["error"]).toMatchObject({ code: -32602, message: "Unknown tool: 'chart_bar'" });
    expect((await poster("/api/mcp-bridge/chart", {}, INIT)).statut).toBe(401);
    expect((await poster("/api/mcp-bridge/chart", { authorization: "Bearer ept_faux" }, INIT)).statut).toBe(
      401,
    );
  });

  it("façade OpenAPI : la famille chart n'est pas exposée (404 comme une famille inconnue, jeton d'outils valide compris)", async () => {
    clearCache();
    const auth = { authorization: `Bearer ${FS}` };
    const spec = await fetch(`${base}/api/tools/chart/openapi.json`, { headers: auth });
    expect(spec.status).toBe(404);
    await spec.arrayBuffer();
    const appel = await fetch(`${base}/api/tools/chart/chart_bar`, {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ data: VENTES }),
    });
    expect(appel.status).toBe(404);
    await appel.arrayBuffer();
  });

  it("entrée app avec une URL réseau : servie par ce serveur, le client n'est plus en processus", () => {
    const reseau = {
      version: 1,
      mcpServers: {
        "elpis-chart": {
          type: "http",
          url: "http://127.0.0.1:8766/mcp/chart",
          "x-elpis": { role: "app", families: ["chart"] },
        },
      },
    };
    writeFileSync(join(dossier, "mcp.json"), JSON.stringify(reseau));
    forgetManifest();
    const entree = load().get("elpis-chart");
    expect([entree?.type, entree?.url, entree?.clientCfg()["type"]]).toEqual([
      "http",
      "http://127.0.0.1:8766/mcp/chart",
      "stdio",
    ]);
  });
});
