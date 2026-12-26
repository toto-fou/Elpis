// SPDX-License-Identifier: MIT
/** apps/toolhost/test/deployment.test.ts — production bundle of the host: built, licences up to date, native modules for the target (database, terminal; `--natif`), started as is by Node (database open, health, gate, MCP facade, terminal), exported stdio, refusals of the launcher, clean stop. */
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

import { ouvrirBase, tableNames } from "@elpis/db";
import { overrideConfig } from "@elpis/config";
import { hostStdioCommand } from "@elpis/mcp";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import WebSocket from "ws";

import {
  licenseBlocks,
  LOCAL_TARGET,
  buildHost,
  hostTableIn,
  hostLicenseTable,
  repositoryLicenses,
} from "../scripts/construire";
import type { HostBuild } from "../scripts/construire";
import { entetes, SVC } from "./aides";
import { portLibre } from "./interop/aides-python";
import { creerFauxDockerTerminal } from "./terminal-aides";

let folder: string;
let built: HostBuild;
let docker: ReturnType<typeof creerFauxDockerTerminal>;

beforeAll(async () => {
  folder = realpathSync(mkdtempSync(path.join(tmpdir(), "elpis-toolhost-bundle-")));
  built = await buildHost(path.join(folder, "dist"));
  docker = creerFauxDockerTerminal(path.join(folder, "docker"));
}, 120_000);

afterAll(() => {
  if (folder) rmSync(folder, { recursive: true, force: true });
});

function environment(port: number, extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    HOME: folder,
    ELPIS_RACINE: path.resolve(import.meta.dirname, "..", "..", ".."),
    TOOLHOST_CONFIG: path.join(folder, "absent.json"),
    ELPIS_DATA_DIR: folder,
    APP_CONFIG_PATH: path.join(folder, "config.json"),
    APP_DB_PATH: path.join(folder, "app.db"),
    APP_MCP_MANIFEST: path.join(folder, "absent-mcp.json"),
    ELPIS_AUDIT_DIR: path.join(folder, "audit"),
    LOCAL_MCP_HOST: "127.0.0.1",
    LOCAL_MCP_PORT: String(port),
    LOCAL_MCP_TOKEN: SVC,
    PATH: `${docker.bin}${path.delimiter}${process.env["PATH"] ?? ""}`,
    ...extra,
  };
}

function launch(
  env: NodeJS.ProcessEnv,
  args: string[] = [],
): { proc: ChildProcess; journal: string[]; exited: Promise<number | null> } {
  const journal: string[] = [];
  const proc = spawn(
    process.execPath,
    ["--enable-source-maps", path.join(built.output, "main.mjs"), ...args],
    { env },
  );
  proc.stdout?.on("data", (m: Buffer) => journal.push(m.toString()));
  proc.stderr?.on("data", (m: Buffer) => journal.push(m.toString()));
  return { proc, journal, exited: new Promise((ok) => proc.once("exit", (code) => ok(code))) };
}

describe("bundle of the tool host", () => {
  it("THIRD_PARTY_LICENSES/npm-toolhost.txt and the host's table in THIRD_PARTY_NOTICES.md are up to date (npm run licences)", () => {
    const root = path.resolve(import.meta.dirname, "..", "..", "..");
    expect(readFileSync(path.join(root, "THIRD_PARTY_LICENSES", "npm-toolhost.txt"), "utf-8")).toBe(
      repositoryLicenses(built.packages),
    );
    expect(hostTableIn(readFileSync(path.join(root, "THIRD_PARTY_NOTICES.md"), "utf-8"))).toBe(
      hostLicenseTable(built.packages),
    );
  });

  it("outputs, sources and licences: each shipped package has its text in THIRD_PARTY_LICENSES/npm-toolhost.txt", () => {
    for (const f of [
      "main.mjs",
      "main.mjs.map",
      "pixels.mjs",
      "calcul-fil.mjs",
      "office-thread.mjs",
      "webp/dec/webp_dec.wasm",
      "LICENCES-TIERS.txt",
      "construction.json",
    ])
      expect(existsSync(path.join(built.output, f)), f).toBe(true);
    const construction = JSON.parse(readFileSync(path.join(built.output, "construction.json"), "utf-8")) as {
      empreinte: string;
      cibles: string[];
      sources: string[];
    };
    expect(construction.empreinte).toBe(built.fingerprint);
    expect(construction.cibles).toEqual([LOCAL_TARGET]);
    expect(construction.sources).toEqual(
      expect.arrayContaining([
        "apps/toolhost/src/main.ts",
        "packages/http/src/app.ts",
        "apps/core/scripts/construire.ts",
      ]),
    );
    expect(construction.sources.filter((s) => s.startsWith("apps/core/"))).toEqual([
      "apps/core/scripts/construire.ts",
    ]);
    expect(built.packages.map((p) => p.nom)).toEqual(
      expect.arrayContaining([
        "fastify",
        "undici",
        "@modelcontextprotocol/sdk",
        "better-sqlite3",
        "node-addon-api",
        "pngjs",
        "jpeg-js",
        "libwebp",
      ]),
    );
    const shipped = licenseBlocks(readFileSync(path.join(built.output, "LICENCES-TIERS.txt"), "utf-8"));
    expect([...shipped.keys()].sort()).toEqual(built.packages.map((p) => `${p.nom} ${p.version}`).sort());
    expect(built.packages.map((p) => `${p.nom} ${p.version}`)).toEqual(
      expect.arrayContaining(["node-pty 1.1.0", "node-addon-api 7.1.1", "better-sqlite3 13.1.1"]),
    );
    expect(shipped.get("node-pty 1.1.0")).toContain("Copyright (c) 2012-2015, Christopher Jeffrey");
    for (const f of [
      `node_modules/node-pty/prebuilds/${LOCAL_TARGET}/pty.node`,
      "node_modules/node-pty/lib/index.js",
      "node_modules/node-pty/LICENSE",
      `node_modules/better-sqlite3/prebuilds/${LOCAL_TARGET}.node`,
    ])
      expect(existsSync(path.join(built.output, f)), f).toBe(true);
  });

  it("--natif: a PTY, a database and a document from the bundle; one without the thread of the Office engine, or a target without binary, is refused", async () => {
    const { journal, exited: exited } = launch(environment(await portLibre()), ["--natif"]);
    expect(await exited, journal.join("")).toBe(0);
    expect(journal.join("")).toMatch(
      /^node-pty 1\.1\.0, better-sqlite3 13\.1\.1, SQLite 3\.\d+\.\d+ \(linux-/u,
    );
    const thread = path.join(built.output, "office-thread.mjs");
    renameSync(thread, `${thread}.away`);
    const partial = launch(environment(await portLibre()), ["--natif"]);
    expect(await partial.exited).toBe(1);
    renameSync(`${thread}.away`, thread);
    expect(partial.journal.join("")).toContain(
      "moteur Office inutilisable : the Office engine is not installed",
    );
    const other = LOCAL_TARGET === "linux-x64" ? "linux-arm64" : "linux-x64";
    await expect(buildHost(path.join(folder, "other"), { targets: [other] })).rejects.toThrow(
      `node-pty : pas de binaire précompilé pour ${other}`,
    );
    await expect(buildHost(path.join(folder, "other"), { targets: ["win32-x64"] })).rejects.toThrow(/cibles/);
    expect(existsSync(path.join(folder, "other"))).toBe(false);
  }, 120_000);

  it("--empreinte: bundle up to date with the sources of the repository; construction.json of other sources, or unreadable, refused (code 1)", async () => {
    const env = environment(await portLibre());
    const current = launch(env, ["--empreinte"]);
    expect(await current.exited, current.journal.join("")).toBe(0);
    expect(current.journal.join("")).toBe(`à jour des sources (${built.fingerprint.slice(0, 12)})\n`);
    const file = path.join(built.output, "construction.json");
    const original = readFileSync(file, "utf-8");
    try {
      writeFileSync(file, original.replace(built.fingerprint, "0".repeat(64)));
      const other = launch(env, ["--empreinte"]);
      expect(await other.exited).toBe(1);
      expect(other.journal.join("")).toMatch(
        /^construit pour d'autres sources \(000000000000 ≠ [0-9a-f]{12}\)\n$/u,
      );
      writeFileSync(file, "not json");
      const unreadable = launch(env, ["--empreinte"]);
      expect(await unreadable.exited).toBe(1);
      expect(unreadable.journal.join("")).toMatch(/^construction\.json illisible : /u);
    } finally {
      writeFileSync(file, original);
    }
  }, 120_000);

  it("started by Node: database of the host open (native module of the bundle), /health open, gate of the API, MCP facade (family served, family not served), obsolete upstream reported, terminal, SIGTERM: exit 0", async () => {
    const port = await portLibre();
    const config = path.join(folder, "fs-git.json");
    writeFileSync(config, JSON.stringify({ families: ["fs", "git"], db_path: path.join(folder, "app.db") }));
    const {
      proc,
      journal,
      exited: exited,
    } = launch(
      environment(port, { TOOLHOST_CONFIG: config, TOOLHOST_MCP_UPSTREAM: "http://127.0.0.1:1/mcp" }),
    );
    try {
      let health: Response | null = null;
      for (let i = 0; i < 200 && health === null; i++) {
        try {
          health = await fetch(`http://127.0.0.1:${port}/health`);
        } catch {
          await new Promise((ok) => setTimeout(ok, 50));
        }
      }
      expect(health?.status, journal.join("")).toBe(200);
      expect(journal.join("")).not.toMatch(/init_db :/u);
      const opened = ouvrirBase({ backend: "sqlite", path: path.join(folder, "app.db") });
      try {
        expect(await tableNames(opened)).toEqual(expect.arrayContaining(["ax_nodes", "schema_migrations"]));
      } finally {
        await opened.fermer();
      }
      expect(await health?.json()).toMatchObject({
        ok: true,
        service: "elpis-toolhost",
        auth: true,
        families: ["fs", "git"],
      });
      expect(journal.join("")).toContain("mcp_upstream ignoré : elpis-tools n'existe plus");
      expect((await fetch(`http://127.0.0.1:${port}/manifest`)).status).toBe(401);
      expect((await fetch(`http://127.0.0.1:${port}/manifest`, { headers: entetes() })).status).toBe(200);
      const withoutToken = await fetch(`http://127.0.0.1:${port}/mcp/fs`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      expect(withoutToken.status).toBe(401);
      const office = await fetch(`http://127.0.0.1:${port}/mcp/office`, {
        method: "POST",
        headers: { authorization: `Bearer ${SVC}` },
        body: "{}",
      });
      expect([office.status, await office.json()]).toEqual([
        503,
        { detail: "MCP service unavailable: family not served by the tool host" },
      ]);
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/terminal`, { headers: entetes() });
      let output = "";
      ws.on("message", (d: Buffer, binary: boolean) => {
        if (binary) output += d.toString("utf-8");
        else if (d.toString().includes("hello")) ws.send(Buffer.from("echo bun$((1+1))dle\r"));
      });
      for (let i = 0; i < 200 && !output.includes("bun2dle"); i++)
        await new Promise((ok) => setTimeout(ok, 25));
      expect(output, journal.join("")).toContain("bun2dle");
      ws.close();
    } finally {
      proc.kill("SIGTERM");
    }
    expect(await exited).toBe(0);
    expect(journal.join("")).toContain("arrêt terminé");
    expect(journal.join("")).not.toContain(SVC);
  }, 60_000);

  it("SIGHUP: graceful stop then exit 75, the restart relance.sh and the unit ask for (SuccessExitStatus=75)", async () => {
    const port = await portLibre();
    const { proc, journal, exited: exited } = launch(environment(port));
    let ready = false;
    for (let i = 0; i < 200 && !ready; i++) {
      // eslint-disable-next-line elpis/no-silent-failure -- the service is not listening yet: poll again
      ready = await fetch(`http://127.0.0.1:${port}/health`).then(
        (r) => r.ok,
        () => false,
      );
      if (!ready) await new Promise((ok) => setTimeout(ok, 50));
    }
    expect(ready, journal.join("")).toBe(true);
    proc.kill("SIGHUP");
    expect(await exited, journal.join("")).toBe(75);
    expect(journal.join("")).toContain("SIGHUP reçu : arrêt gracieux");
    expect(journal.join("")).toContain("arrêt terminé");
  }, 60_000);

  it("--familles-natives: families served by the host (configuration, then --families), without starting, office included; --familles-relayees: empty line; familles_natives of toolhost.json ignored", async () => {
    const env = environment(await portLibre(), { LOCAL_MCP_TOOL_FAMILIES: "git,fs,office" });
    const output = async (args: string[], e = env): Promise<string> => {
      const p = launch(e, args);
      expect(await p.exited).toBe(0);
      return p.journal.join("");
    };
    expect(await output(["--familles-relayees"])).toBe("\n");
    expect(await output(["--familles-natives"])).toBe("fs,git,office\n");
    expect(await output(["--familles-natives", "--families", "shell,office"])).toBe("shell,office\n");
    const withAccount = await output(["--familles-natives", "--families", "shell,todo"]);
    expect(withAccount).toContain("shell\n");
    expect(withAccount).toContain("famille todo non servie par l'hôte d'outils : ignorée");
    writeFileSync(path.join(folder, "relayed.json"), JSON.stringify({ familles_natives: [] }));
    const relayed = { ...env, TOOLHOST_CONFIG: path.join(folder, "relayed.json") };
    expect(await output(["--familles-natives"], relayed)).toBe("fs,git,office\n");
  }, 60_000);

  it("exported stdio (`hostStdioCommand`): the bundle serves its native family without a port, the tools of the golden", async () => {
    writeFileSync(
      path.join(folder, "natives.json"),
      JSON.stringify({ familles_natives: ["fs"], db_path: path.join(folder, "natives.db") }),
    );
    const root = path.join(folder, "root");
    mkdirSync(path.join(root, "apps", "toolhost"), { recursive: true });
    symlinkSync(built.output, path.join(root, "apps", "toolhost", "dist"));
    const restore = overrideConfig({ PROJECT_ROOT: root });
    const fallback = hostStdioCommand(["fs"]);
    restore();
    expect([fallback.command, ...fallback.args]).toEqual([
      process.execPath,
      path.join(root, "apps", "toolhost", "dist", "main.mjs"),
      "--stdio",
      "--families",
      "fs",
    ]);
    const port = await portLibre();
    const client = new Client({ name: "bundle-test", version: "1" });
    await client.connect(
      new StdioClientTransport({
        command: fallback.command,
        args: fallback.args,
        env: {
          ...(environment(port, {
            TOOLHOST_CONFIG: path.join(folder, "natives.json"),
          }) as Record<string, string>),
          ...fallback.env,
        },
        stderr: "ignore",
      }),
    );
    try {
      expect((await client.listTools()).tools.map((o) => o.name)).toEqual([
        "read_file",
        "write_file",
        "edit_file",
        "list_files",
        "manage_files",
        "code",
      ]);
      const attempt = await new Promise<string>((exited) => {
        const s = connect(port, "127.0.0.1");
        s.once("connect", () => {
          s.destroy();
          exited("open");
        });
        s.once("error", (e: NodeJS.ErrnoException) => exited(e.code ?? "error"));
      });
      expect(attempt).toBe("ECONNREFUSED");
    } finally {
      await client.close();
    }
  }, 60_000);

  it("refusal of the launcher: bind outside the loopback without token (code 2)", async () => {
    const port = await portLibre();
    const withoutToken = launch(environment(port, { LOCAL_MCP_HOST: "0.0.0.0", LOCAL_MCP_TOKEN: "" }));
    expect(await withoutToken.exited).toBe(2);
    expect(withoutToken.journal.join("")).toContain("REFUS : bind 0.0.0.0");
  }, 60_000);
});
