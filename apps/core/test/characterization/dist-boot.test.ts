// SPDX-License-Identifier: MIT
/** apps/core/test/characterization/dist-boot.test.ts — boots the built bundles (core main and admin, toolhost) on free ports and temporary folders and waits for a 200 health check; skipped unless ELPIS_SMOKE_DIST=1. */
import { randomBytes } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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

/** Writable folders and files of the core and toolhost (relative to the temporary folder): every one is redirected, none may stay under the repository. */
const WRITABLE_DIRS: Readonly<Record<string, string>> = {
  APP_SANDBOX_DIR: "sandboxes",
  APP_MEMORY_DIR: "memory",
  MCP_MEMORY_ROOT: "memory",
  APP_SKILLS_DIR: "skills",
  APP_USER_SKILLS_DIR: "user_skills",
  APP_SKINS_DIR: "skins",
  SKINS_DIR: "skins",
  MCP_SERVERS_DIR: "mcp",
  APP_FILE_HISTORY_DIR: "file-history",
  APP_OFFICE_CACHE_DIR: "office-cache",
  CHART_CACHE_DIR: "charts",
  ELPIS_APP_LOG_DIR: "logs",
  ELPIS_AUDIT_DIR: "audit",
  ELPIS_BROWSER_CA_DIR: "browser-ca",
  ELPIS_CHAT_LOCK_DIR: "chat-locks",
  ELPIS_CHAT_RUNS_DIR: "chat-runs",
  ELPIS_ENGINE_ACCESS_DIR: "engine-access",
  ELPIS_OFFICE_LOCK_DIR: "office-locks",
  ELPIS_RAG_ACCESS_DIR: "rag-access",
  ELPIS_RUNTIME_DIR: "runtime",
  ELPIS_TASK_RESUME_DIR: "task-resume",
};
const WRITABLE_FILES: Readonly<Record<string, string>> = {
  APP_CONFIG_PATH: "config.json",
  TOOLHOST_CONFIG: "config.json",
  APP_DB_PATH: "db/app.db",
  APP_ENCRYPTION_KEY_PATH: "keys/encryption.key",
  APP_SESSION_SECRET_FILE: "keys/session.secret",
  ELPIS_AUDIT_KEY_PATH: "keys/audit.key",
  ELPIS_VAULT_KEY_PATH: "keys/vault.key",
  ELPIS_CA_FILE: "keys/ca.pem",
};
/** Repository paths where a run could leave state; compared before and after. */
const STATE_PATHS = [
  "user_db",
  "logs",
  "config.json*",
  "toolhost.json*",
  "user_sandboxes",
  "user_skills",
  "skins_utilisateur",
  ".vault*",
];

function repositoryState(): string {
  return execFileSync("git", ["status", "--porcelain", "--ignored", "--", ...STATE_PATHS], {
    cwd: ROOT,
    encoding: "utf-8",
  });
}

const stateBefore = enabled ? repositoryState() : "";

/** Reduced environment: the repository is the read-only code root (frontend, system prompts), everything writable lives under a fresh temporary folder. */
function environment(name: string, extra: Record<string, string>): { env: NodeJS.ProcessEnv; dir: string } {
  const dir = mkdtempSync(path.join(tmpdir(), `elpis-smoke-${name}-`));
  tempDirs.push(dir);
  mkdirSync(path.join(dir, "home"));
  for (const d of new Set(Object.values(WRITABLE_DIRS))) mkdirSync(path.join(dir, d));
  for (const f of new Set(Object.values(WRITABLE_FILES)))
    mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
  writeFileSync(path.join(dir, "config.json"), "{}");
  // Key files are read, never created, by the services: provision them the way the installer does (private, 0600).
  const secret = (file: string, content: string): void =>
    writeFileSync(path.join(dir, file), `${content}\n`, { mode: 0o600 });
  secret(WRITABLE_FILES["APP_SESSION_SECRET_FILE"] as string, `ELPIS_${randomBytes(32).toString("hex")}`);
  secret(WRITABLE_FILES["APP_ENCRYPTION_KEY_PATH"] as string, randomBytes(32).toString("base64url"));
  secret(WRITABLE_FILES["ELPIS_VAULT_KEY_PATH"] as string, randomBytes(32).toString("base64"));
  secret(WRITABLE_FILES["ELPIS_AUDIT_KEY_PATH"] as string, randomBytes(32).toString("hex"));
  const env: NodeJS.ProcessEnv = {
    ELPIS_AUDIT_KEY_REQUIRED: "1",
    PATH: process.env["PATH"] ?? "",
    HOME: path.join(dir, "home"),
    TMPDIR: dir,
    ELPIS_RACINE: ROOT,
    ...extra,
  };
  for (const [k, v] of Object.entries(WRITABLE_DIRS)) env[k] = path.join(dir, v);
  for (const [k, v] of Object.entries(WRITABLE_FILES)) env[k] = path.join(dir, v);
  return { env, dir };
}

interface Child {
  process: ChildProcess;
  stderr: string[];
  failure: Error | null;
}

function launch(bundle: string, boot: { env: NodeJS.ProcessEnv; dir: string }): Child {
  const proc = spawn(process.execPath, [path.join(ROOT, bundle)], {
    env: boot.env,
    cwd: boot.dir,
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
  if (!enabled) return;
  expect(tempDirs.filter((d) => existsSync(d))).toEqual([]);
  expect(repositoryState(), "a run wrote state under the repository").toBe(stateBefore);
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
