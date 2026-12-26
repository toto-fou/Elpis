// SPDX-License-Identifier: MIT
/** apps/core/test/tools/mcp/host-families.test.ts — tool host entry with several families: one MCP connection per family, merged tools (aggregated tools/list), identity, progress, heartbeats and abort per connection; a family unreachable, silent or with a lost session does not affect the others. */
import { DOSSIER_MOTEUR } from "../../moteur-environnement";

import { writeFileSync } from "node:fs";
import path from "node:path";

import { FAMILY_NAMES, forgetManifest, PoolMcp } from "@elpis/mcp";
import type { McpConfig } from "@elpis/mcp";
import { getUsername, Heartbeat } from "@elpis/mcp-tools";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { argumentsRequis, hoteDesGoldens, lireGolden } from "@elpis/mcp-tools/test";
import type { HoteGoldens } from "@elpis/mcp-tools/test";
import { installerCrochetJournal } from "../../../src/journal";
import {
  setFamilyTimeout,
  McpHttpClient,
  McpPerFamilyClient,
  familyTimeoutMs,
  runMcpTool,
  resolveMcpClient,
} from "../../../src/tools/mcp/clients";

type Dict = Record<string, unknown>;

const SENTINEL: McpConfig = {
  type: "stdio",
  name: "Outils Locaux",
  command: "DEFAULT_LOCAL_PYTHON",
  manifest: "elpis-tools",
};
/** Structured content of the call, without the `result` envelope of outputs wrapped by FastMCP. */
const output = (r: unknown): unknown => {
  const sc = (r as { structuredContent?: Dict }).structuredContent;
  return sc && "result" in sc ? sc["result"] : sc;
};
const MERGED = FAMILY_NAMES.flatMap((f) => lireGolden(f).outils);
/** One tool per family whose output schema accepts the test answer. */
const TOOL: Record<string, string> = { fs: "code", memory: "memory", git: "git_query" };
const args = (family: string): Record<string, unknown> =>
  argumentsRequis(lireGolden(family), TOOL[family] ?? "");

let host: HoteGoldens;
const pools: PoolMcp[] = [];
const file = path.join(DOSSIER_MOTEUR, "mcp-host-families.json");

function declare(entry: Dict): void {
  writeFileSync(file, JSON.stringify({ mcpServers: { "elpis-tools": entry } }));
  forgetManifest();
}

function pool(o: Partial<ConstructorParameters<typeof PoolMcp>[0]> = {}): PoolMcp {
  const p = new PoolMcp({ rejouable: () => true, parallelisme: () => 4, ttlOutilsS: () => 360, ...o });
  pools.push(p);
  return p;
}

beforeAll(async () => {
  host = await hoteDesGoldens({
    families: FAMILY_NAMES,
    answer: async (name, family, _args, ctx) => {
      const ms = Number(ctx.meta?.["attente_ms"] ?? 0);
      if (ms > 0) {
        await ctx.reportProgress(1, 2, `${family} halfway`);
        await new Heartbeat(ctx, { intervalS: 0.03 }).avec(() => new Promise((done) => setTimeout(done, ms)));
      }
      return { ok: true, outil: name, famille: family, compte: getUsername(ctx) };
    },
  });
  vi.stubEnv("APP_MCP_MANIFEST", file);
});

afterEach(async () => {
  for (const p of pools.splice(0)) {
    await p.closeAll();
    await p.attendreFermetures();
  }
  host.paths.length = 0;
  host.down.clear();
  host.silent.clear();
  setFamilyTimeout(undefined);
  installerCrochetJournal(null);
});

afterAll(async () => {
  vi.unstubAllEnvs();
  forgetManifest();
  await host.stop();
});

const toolhost = (families: readonly string[], url = `${host.base}/mcp`): Dict => ({
  type: "http",
  url,
  "x-elpis": { role: "toolhost", families: families },
});

describe("tool host entry with several families", () => {
  it("one connection per family; merged tools = aggregated tools/list (goldens: names, order, definitions) = single connection to /mcp", async () => {
    declare(toolhost([...FAMILY_NAMES].reverse()));
    const [client, tools] = await pool().getOrConnect(SENTINEL, resolveMcpClient);
    expect(client).toBeInstanceOf(McpPerFamilyClient);
    expect(tools).toEqual(MERGED);
    expect(tools).toHaveLength(91);
    const paths = new Set(host.paths.map((c) => c.split("?")[0]));
    expect([...paths].sort()).toEqual(FAMILY_NAMES.map((f) => `/mcp/${f}`).sort());

    const unique = new McpHttpClient(`${host.base}/mcp`);
    try {
      await unique.connecter(new AbortController().signal);
      expect(await unique.listerOutils(new AbortController().signal)).toEqual(tools);
    } finally {
      await unique.fermer();
    }
  });

  it("a single family, an entry that is no mount root, a personal network entry: one connection, to the declared URL", async () => {
    declare(toolhost(["fs"]));
    const p = pool();
    const [single, tools] = await p.getOrConnect(SENTINEL, resolveMcpClient);
    expect(single).toBeInstanceOf(McpHttpClient);
    expect(tools).toEqual(MERGED);
    expect(new Set(host.paths.map((c) => c.split("?")[0]))).toEqual(new Set(["/mcp"]));

    declare(toolhost(["fs", "todo"], `${host.base}/mcp/fs`));
    expect(resolveMcpClient(SENTINEL)).toBeInstanceOf(McpHttpClient);
    declare({ ...toolhost(["fs", "todo"]), "x-elpis": { role: "app", families: ["fs", "todo"] } });
    expect(resolveMcpClient(SENTINEL)).toBeInstanceOf(McpHttpClient);
    expect(resolveMcpClient({ type: "http", name: "perso", url: `${host.base}/mcp` })).toBeInstanceOf(
      McpHttpClient,
    );
  });

  it("SSE: one connection per family on /sse/<family>", async () => {
    declare({ ...toolhost(["fs", "todo"], `${host.base}/sse`), type: "sse" });
    const [client, tools] = await pool().getOrConnect(SENTINEL, resolveMcpClient);
    expect(client).toBeInstanceOf(McpPerFamilyClient);
    expect(tools).toEqual([...lireGolden("fs").outils, ...lireGolden("todo").outils]);
    expect(host.paths.filter((c) => c.startsWith("/sse")).sort()).toEqual(["/sse/fs", "/sse/todo"]);
  });

  it("`_meta` identity, progress and heartbeats go to the call of their connection; aborting a call lets the other family finish", async () => {
    declare(toolhost(FAMILY_NAMES));
    const p = pool();
    const call = (family: string, account: string, id: string, ms: number, signal?: AbortSignal) => {
      const progress: string[] = [];
      const beats: unknown[] = [];
      const r = p.callTool(SENTINEL, TOOL[family] ?? "", args(family), {
        resolveClient: resolveMcpClient,
        meta: { username: account, call_id: id, attente_ms: ms },
        onProgress: (x) => void progress.push(String(x.message)),
        onLog: (x) => void beats.push((x["data"] as Dict | undefined)?.["extra"]),
        signal,
      });
      return { r, progres: progress, battements: beats };
    };
    const a = call("fs", "alice", "a", 200);
    const b = call("memory", "bob", "b", 200);
    expect(output(await a.r)).toMatchObject({ famille: "fs", compte: "alice" });
    expect(output(await b.r)).toMatchObject({ famille: "memory", compte: "bob" });
    expect(a.progres).toEqual(["fs halfway"]);
    expect(b.progres).toEqual(["memory halfway"]);
    expect(a.battements.length).toBeGreaterThan(0);
    expect(a.battements.every((x) => (x as Dict)["call_id"] === "a")).toBe(true);
    expect(b.battements.every((x) => (x as Dict)["call_id"] === "b")).toBe(true);

    const stop = new AbortController();
    const long = call("fs", "alice", "c", 2000, stop.signal);
    const short = call("git", "bob", "d", 300);
    setTimeout(() => stop.abort(), 100);
    await expect(long.r).rejects.toThrow();
    expect(output(await short.r)).toMatchObject({ famille: "git", compte: "bob" });
    expect(p.entree(SENTINEL)?.healthy).toBe(true);
  });

  it("a family unreachable: the others served, a warning in the log, a readable refusal; it comes back at the refresh; all unreachable = entry down", async () => {
    declare(toolhost(FAMILY_NAMES));
    const lines: string[] = [];
    installerCrochetJournal((level, message) => void lines.push(`${level} ${message}`));
    host.down.add("desktop");
    const loads: number[] = [];
    const p = pool({ relisteIncompletS: 0.05, surConnexionIntegree: (o) => void loads.push(o.length) });
    const [client, tools] = await p.getOrConnect(SENTINEL, resolveMcpClient);
    expect(tools).toEqual(MERGED.filter((t) => !String(t["name"]).startsWith("desktop_")));
    expect((client as McpPerFamilyClient).incomplet()).toBe(true);
    expect(
      lines.filter((l) =>
        l.includes("famille(s) desktop de 'elpis-tools' injoignable(s), outils retirés : HTTP 503"),
      ),
    ).toHaveLength(1);
    const owners = new Map(MERGED.map((t) => [String(t["name"]), SENTINEL]));
    const refusal = JSON.parse(
      await runMcpTool(owners, "desktop_session", {}, { timeoutS: 5, pool: p }),
    ) as Dict;
    expect(refusal["error"]).toContain("famille(s) desktop de 'elpis-tools' injoignable(s)");
    expect(
      JSON.parse(
        await runMcpTool(owners, TOOL["git"] ?? "", args("git"), {
          timeoutS: 5,
          pool: p,
          meta: { username: "u" },
        }),
      ),
    ).toMatchObject({ famille: "git", compte: "u" });

    host.down.clear();
    await new Promise((done) => setTimeout(done, 80));
    expect((await p.getOrConnect(SENTINEL, resolveMcpClient))[1]).toEqual(MERGED);
    expect(loads).toEqual([81, 91]);
    expect((client as McpPerFamilyClient).incomplet()).toBe(false);
    expect(
      JSON.parse(await runMcpTool(owners, "desktop_session", {}, { timeoutS: 5, pool: p })),
    ).toMatchObject({ famille: "desktop" });

    host.down.add("desktop");
    await client.listerOutils(new AbortController().signal);
    expect(
      lines.filter((l) => l.includes("famille(s) desktop de 'elpis-tools' injoignable(s)")),
    ).toHaveLength(2);

    for (const f of FAMILY_NAMES) host.down.add(f);
    await expect(pool().getOrConnect(SENTINEL, resolveMcpClient)).rejects.toThrow(
      "Échec connexion MCP 'Outils Locaux'",
    );
  });

  it("the limit of a family is an integer whatever the handshake time (AbortSignal.timeout requires it), and no limit when it is infinite", () => {
    expect([30, 20, 10, 5, 0.5].map(familyTimeoutMs)).toEqual([20000, 13333, 6666, 3333, 333]);
    expect([Infinity, Number.NaN].map(familyTimeoutMs)).toEqual([null, null]);
    for (const s of [10, 20, 7]) expect(() => AbortSignal.timeout(familyTimeoutMs(s) ?? 0)).not.toThrow();
  });

  it("a family that does not answer is removed at its limit, the others are served", async () => {
    declare(toolhost(FAMILY_NAMES));
    const lines: string[] = [];
    installerCrochetJournal((level, message) => void lines.push(`${level} ${message}`));
    setFamilyTimeout(1000);
    host.silent.add("browser");
    const [, tools] = await pool().getOrConnect(SENTINEL, resolveMcpClient);
    expect(tools).toEqual(MERGED.filter((t) => !String(t["name"]).startsWith("pw_")));
    expect(
      lines.some((l) =>
        l.includes(
          "famille(s) browser de 'elpis-tools' injoignable(s), outils retirés : pas de réponse en 1 s",
        ),
      ),
    ).toBe(true);
  });

  it("session lost on a family: it alone is reopened and the call replayed; the long call of another family finishes, the entry is not reconnected", async () => {
    declare(toolhost(FAMILY_NAMES));
    const lines: string[] = [];
    installerCrochetJournal((level, message) => void lines.push(`${level} ${message}`));
    const p = pool();
    await p.getOrConnect(SENTINEL, resolveMcpClient);
    const entry = p.entree(SENTINEL);
    const options = (account: string, ms = 0) => ({
      resolveClient: resolveMcpClient,
      meta: { username: account, attente_ms: ms },
    });
    const long = p.callTool(SENTINEL, "desktop_session", {}, options("bob", 600));
    await new Promise((done) => setTimeout(done, 50));
    host.forgetSessions("fs");
    expect(output(await p.callTool(SENTINEL, TOOL["fs"] ?? "", args("fs"), options("alice")))).toMatchObject({
      famille: "fs",
      compte: "alice",
    });
    expect(output(await long)).toMatchObject({ famille: "desktop", compte: "bob" });
    expect(p.entree(SENTINEL)).toBe(entry);
    expect(entry?.healthy).toBe(true);
    expect(lines.some((l) => l.includes("connexion à la famille 'fs' de 'elpis-tools' coupée"))).toBe(true);
  });

  it("a family that goes down on the way: a readable error for it, the others served, the entry kept; an abort during the refresh breaks nothing", async () => {
    declare(toolhost(FAMILY_NAMES));
    const p = pool();
    const [client] = await p.getOrConnect(SENTINEL, resolveMcpClient);
    const entry = p.entree(SENTINEL);
    const owners = new Map(MERGED.map((t) => [String(t["name"]), SENTINEL]));
    host.down.add("git");
    host.forgetSessions("git");
    const refusal = JSON.parse(
      await runMcpTool(owners, TOOL["git"] ?? "", args("git"), { timeoutS: 5, pool: p }),
    ) as Dict;
    expect(refusal["error"]).toContain(
      "Tool 'git_query' unavailable: family 'git' of 'elpis-tools' unreachable.",
    );
    expect(
      JSON.parse(await runMcpTool(owners, TOOL["memory"] ?? "", args("memory"), { timeoutS: 5, pool: p })),
    ).toMatchObject({ famille: "memory" });
    expect(p.entree(SENTINEL)).toBe(entry);

    host.down.clear();
    const stop = new AbortController();
    const listing = client.listerOutils(stop.signal);
    stop.abort();
    await expect(listing).rejects.toThrow();
    expect(
      JSON.parse(await runMcpTool(owners, TOOL["git"] ?? "", args("git"), { timeoutS: 5, pool: p })),
    ).toMatchObject({ famille: "git" });
    expect(
      JSON.parse(await runMcpTool(owners, TOOL["fs"] ?? "", args("fs"), { timeoutS: 5, pool: p })),
    ).toMatchObject({ famille: "fs" });
  });
});
