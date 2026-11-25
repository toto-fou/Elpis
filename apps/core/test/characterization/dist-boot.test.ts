// SPDX-License-Identifier: MIT
/** apps/core/test/characterization/dist-boot.test.ts — boots the built bundles (core main and admin, toolhost) on free ports and temporary folders and waits for a 200 health check; skipped unless ELPIS_SMOKE_DIST=1. */
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "..", "..", "..", "..");
const enabled = process.env["ELPIS_SMOKE_DIST"] === "1";
const children: Child[] = [];
const tempDirs: string[] = [];

function killAll(signal: NodeJS.Signals): void {
  for (const c of children)
    if (c.process.exitCode === null && c.process.signalCode === null) c.process.kill(signal);
}
// A crashed test run must not leave bundles listening.
process.once("exit", () => killAll("SIGKILL"));

/** Free port asked from the OS, never a fixed one (8001, 8002 and 8765 serve the trial instance). */
async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });
}

/** Reduced environment: nothing from the running instance, everything under a fresh temporary folder. */
function environment(name: string, extra: Record<string, string>): NodeJS.ProcessEnv {
  const dir = mkdtempSync(path.join(tmpdir(), `elpis-smoke-${name}-`));
  tempDirs.push(dir);
  for (const d of ["home", "sandboxes", "db", "audit"]) mkdirSync(path.join(dir, d));
  writeFileSync(path.join(dir, "config.json"), "{}");
  return {
    PATH: process.env["PATH"] ?? "",
    HOME: path.join(dir, "home"),
    TMPDIR: dir,
    ELPIS_RACINE: dir,
    APP_CONFIG_PATH: path.join(dir, "config.json"),
    APP_DB_PATH: path.join(dir, "db", "app.db"),
    APP_SANDBOX_DIR: path.join(dir, "sandboxes"),
    ELPIS_AUDIT_DIR: path.join(dir, "audit"),
    ELPIS_AUDIT_KEY_PATH: path.join(dir, "audit", "key"),
    TOOLHOST_CONFIG: path.join(dir, "config.json"),
    ...extra,
  };
}

interface Child {
  process: ChildProcess;
  stderr: string[];
  failure: Error | null;
}

function launch(bundle: string, env: NodeJS.ProcessEnv): Child {
  const proc = spawn(process.execPath, [path.join(ROOT, bundle)], {
    env,
    stdio: ["ignore", "ignore", "pipe"],
  });
  const child: Child = { process: proc, stderr: [], failure: null };
  proc.stderr?.on("data", (d: Buffer) => {
    child.stderr.push(d.toString());
    if (child.stderr.length > 50) child.stderr.shift();
  });
  proc.once("error", (e) => (child.failure = e));
  children.push(child);
  return child;
}

async function waitFor200(url: string, child: Child, timeoutMs = 60_000): Promise<number> {
  const tail = (): string => child.stderr.join("").slice(-2_000);
  const end = Date.now() + timeoutMs;
  for (;;) {
    if (child.failure !== null) throw new Error(`spawn failed: ${child.failure.message}`);
    if (child.process.exitCode !== null)
      throw new Error(`process exited (code ${child.process.exitCode}) before ${url}\n${tail()}`);
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(2_000) });
      if (r.status === 200) return r.status;
    } catch (e) {
      // Only "not listening yet" keeps the polling going: a refused or failed connection, or the per-request timeout.
      const expected = e instanceof TypeError || (e instanceof DOMException && e.name === "TimeoutError");
      if (!expected) throw e;
    }
    if (Date.now() > end) throw new Error(`${url}: no 200 within ${timeoutMs} ms\n${tail()}`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

afterAll(async () => {
  killAll("SIGTERM");
  const stopped = Promise.all(
    children.map(
      (c) =>
        new Promise<void>((resolve) => {
          if (c.process.exitCode !== null || c.process.signalCode !== null) resolve();
          else c.process.once("exit", () => resolve());
        }),
    ),
  );
  const forced = setTimeout(() => killAll("SIGKILL"), 5_000);
  await stopped;
  clearTimeout(forced);
  for (const d of tempDirs) rmSync(d, { recursive: true, force: true });
}, 30_000);

describe.skipIf(!enabled)("built bundles boot (dist)", () => {
  it.each(["main", "admin"] as const)(
    "core %s answers 200 on /api/health",
    async (mode) => {
      const port = await freePort();
      const child = launch(
        "apps/core/dist/main.mjs",
        environment(`core-${mode}`, { APP_MODE: mode, BIND: `127.0.0.1:${port}` }),
      );
      expect(await waitFor200(`http://127.0.0.1:${port}/api/health`, child)).toBe(200);
    },
    90_000,
  );

  it("toolhost answers 200 on /health", async () => {
    const port = await freePort();
    const child = launch(
      "apps/toolhost/dist/main.mjs",
      environment("toolhost", {
        LOCAL_MCP_HOST: "127.0.0.1",
        LOCAL_MCP_PORT: String(port),
        LOCAL_MCP_TRANSPORT: "http",
      }),
    );
    expect(await waitFor200(`http://127.0.0.1:${port}/health`, child)).toBe(200);
  }, 90_000);
});
