// SPDX-License-Identifier: MIT
/** tools/demo/instance.mts — isolated demo instance: own root under .instance/, ports 38xxx, fake engine, tool host and the demo account's sandbox. */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { MODEL } from "./engine.mts";
import type { Lang } from "./language.mts";

export const REPO = path.resolve(import.meta.dirname, "..", "..");
export const ROOT = path.join(import.meta.dirname, ".instance");
export const PORTS = { main: 38001, admin: 38002, toolhost: 38765, engine: 38080 } as const;
export const MAIN_URL = `http://127.0.0.1:${PORTS.main}`;
// Demo-only id and name: containers are named `elpis-sb-<name>` and labelled `elpis.user_id`, shared by all instances.
export const ACCOUNT = { id: 4242, username: "alex", password: "demo-Passw0rd-2026" } as const;

const SECRET = randomBytes(36).toString("base64");
const FAMILIES = ["elpis-fs", "elpis-shell", "elpis-git", "elpis-chart", "elpis-memory", "elpis-todo"];
// Specific to an install: never taken from the repository.
const OWN_ENTRIES = new Set([
  "user_db",
  "user_sandboxes",
  "logs",
  "config.json",
  "mcp.json",
  ".env",
  "tools",
  ".git",
  "node_modules",
]);

function config(): Record<string, unknown> {
  return {
    llama: { ip: "127.0.0.1", port: String(PORTS.engine), model: MODEL, engine: "llamacpp" },
    security: { https: { enabled: false }, listen: "local", session: { https_only: false } },
    executors: { idle_kill_hours: 0 },
  };
}

/** The example `mcp.json` reduced to the demo families, on the demo port; no tool host during bootstrap. */
function manifest(withHost: boolean): string {
  const ex = JSON.parse(readFileSync(path.join(REPO, "mcp.example.json"), "utf8")) as Record<
    string,
    Record<string, Record<string, unknown>>
  >;
  const servers = Object.fromEntries(
    Object.entries(ex["mcpServers"]!)
      .filter(([name, s]) => FAMILIES.includes(name) && (withHost || s["type"] === "inprocess"))
      .map(([name, s]) => [name, { ...s, "x-elpis": { ...(s["x-elpis"] as object), default_on: true } }]),
  );
  const m = withHost ? { ...ex, mcpServers: servers } : { version: 1, mcpServers: servers };
  return JSON.stringify(m, null, 1)
    .replaceAll(":8765", `:${PORTS.toolhost}`)
    .replaceAll(": 8765", `: ${PORTS.toolhost}`);
}

const docker = (...a: string[]) =>
  execFileSync("docker", a, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/** Removes the demo sandbox container and folder: only `elpis-sb-<account>` labelled with the demo id is touched. */
export function cleanup(): void {
  const name = `elpis-sb-${ACCOUNT.username}`;
  const uid = (() => {
    try {
      return docker("inspect", "--format", '{{index .Config.Labels "elpis.user_id"}}', name);
    } catch {
      return null;
    }
  })();
  if (uid !== null && uid !== String(ACCOUNT.id))
    throw new Error(`${name} belongs to another instance (user_id=${uid}): nothing deleted`);
  if (uid !== null) docker("rm", "-fv", name);
  const sandboxes = path.join(ROOT, "user_sandboxes");
  // /work files belong to the container user: removed by a throwaway container of the sandbox image.
  if (existsSync(path.join(sandboxes, ACCOUNT.username))) {
    const image = docker("image", "ls", "elpis/sandbox", "--format", "{{.Repository}}:{{.Tag}}").split(
      "\n",
    )[0]!;
    docker(
      "run",
      "--rm",
      "--network",
      "none",
      "-v",
      `${sandboxes}:/bacs`,
      "--entrypoint",
      "rm",
      image,
      "-rf",
      `/bacs/${ACCOUNT.username}`,
    );
  }
  rmSync(ROOT, { recursive: true, force: true });
}

function prepare(o: InstanceOptions): void {
  cleanup();
  mkdirSync(ROOT);
  for (const name of readdirSync(REPO))
    if (!OWN_ENTRIES.has(name)) symlinkSync(path.join(REPO, name), path.join(ROOT, name));
  for (const d of ["user_db/logs", "user_db/run/charts", "user_sandboxes", "logs"])
    mkdirSync(path.join(ROOT, d), { recursive: true });
  for (const d of ["user_db", "user_db/run", "user_db/run/charts"]) chmodSync(path.join(ROOT, d), 0o700);
  writeFileSync(path.join(ROOT, "user_db", ".local_mcp_token"), randomBytes(24).toString("base64url"), {
    mode: 0o600,
  });
  writeFileSync(path.join(ROOT, "config.json"), JSON.stringify({ ...config(), ...o.config }, null, 1));
  writeFileSync(path.join(ROOT, "mcp.json"), manifest(false));
  o.seed?.(path.join(ROOT, "user_sandboxes", ACCOUNT.username, "work"));
}

/** Environment of a service: nothing inherited from another instance (APP_, ELPIS_, LLAMA_…), everything points under .instance/. */
function serviceEnv(service: "main" | "toolhost"): NodeJS.ProcessEnv {
  const e = Object.fromEntries(
    Object.entries(process.env).filter(
      ([k]) =>
        !/^(APP_|ELPIS_|LLAMA_|LOCAL_MCP|MAIN_|ADMIN_|BIND|PLAYWRIGHT_|CHART_|TOOLHOST_|FIREFOX_)/.test(k),
    ),
  );
  const common = {
    ...e,
    ELPIS_RACINE: ROOT,
    ELPIS_HTTPS_MODE: "off",
    APP_SANDBOX_DIR: path.join(ROOT, "user_sandboxes"),
    CHART_CACHE_DIR: path.join(ROOT, "user_db", "run", "charts"),
  };
  if (service === "toolhost")
    return {
      ...common,
      LOCAL_MCP_TRANSPORT: "streamable-http",
      LOCAL_MCP_HOST: "127.0.0.1",
      LOCAL_MCP_PORT: String(PORTS.toolhost),
      TOOLHOST_APP_URL: MAIN_URL,
    };
  return {
    ...common,
    APP_MODE: service,
    APP_SERVICE: service,
    BIND: `127.0.0.1:${PORTS[service]}`,
    APP_SESSION_SECRET: SECRET,
    LOCAL_MCP_URL: `http://127.0.0.1:${PORTS.toolhost}/mcp`,
    MAIN_INTERNAL_URL: MAIN_URL,
    MAIN_PUBLIC_URL: `${MAIN_URL}/`,
    ADMIN_PUBLIC_URL: `http://127.0.0.1:${PORTS.admin}/admin`,
  };
}

function launch(name: string, argv: string[], env: NodeJS.ProcessEnv = process.env): ChildProcess {
  const log = openSync(path.join(ROOT, "logs", `${name}.log`), "a");
  return spawn(argv[0]!, argv.slice(1), {
    cwd: ROOT,
    env,
    stdio: ["ignore", log, log],
    detached: true,
  });
}

function stop(p: ChildProcess): Promise<void> {
  return new Promise((ok) => {
    if (p.exitCode !== null) return ok();
    p.once("exit", () => ok());
    try {
      process.kill(-p.pid!, "SIGTERM");
    } catch {
      ok();
    }
  });
}

async function waitHealthy(url: string, timeout = 60_000): Promise<void> {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      if ((await fetch(url)).status < 500) return;
    } catch {
      /* not ready yet */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`${url} unreachable (logs: ${path.join(ROOT, "logs")})`);
}

/** Waits for the core to announce the model: an interface loaded earlier keeps saying it has none. */
async function modelAnnounced(cookie: string, timeout = 30_000): Promise<void> {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const r = await fetch(`${MAIN_URL}/api/llm/models`, { headers: { cookie } }).catch(() => null);
    const d = r?.ok ? ((await r.json()) as { models?: string[] }) : null;
    if (d?.models?.includes(MODEL)) return;
    await new Promise((ok) => setTimeout(ok, 500));
  }
  throw new Error(`model ${MODEL} not announced by the core`);
}

export async function login(username: string = ACCOUNT.username): Promise<string> {
  const r = await fetch(`${MAIN_URL}/api/login-lite`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password: ACCOUNT.password }),
  });
  if (!r.ok) throw new Error(`sign-in ${username}: ${r.status} ${await r.text()}`);
  return (r.headers.get("set-cookie") ?? "").split(";")[0]!;
}

/** Local bootstrap ("admin", no tool host), then the account renamed and renumbered before any Docker access; past conversations inserted. */
async function bootstrapAccount(conversations: readonly Conversation[]): Promise<void> {
  await login("admin");
  const db = new DatabaseSync(path.join(ROOT, "user_db", "app.db"));
  db.prepare("UPDATE users SET id = ?, username = ? WHERE username = 'admin'").run(
    ACCOUNT.id,
    ACCOUNT.username,
  );
  const insert = db.prepare(
    "INSERT INTO chats(id, user_id, title, messages_json, updated_at, archived) VALUES (?, ?, ?, ?, ?, 0)",
  );
  const now = Date.now() / 1000;
  for (const c of conversations) {
    const messages = [
      { role: "user", content: c.question },
      { role: "assistant", content: c.answer },
    ];
    insert.run(
      randomBytes(12).toString("hex"),
      ACCOUNT.id,
      c.title,
      JSON.stringify(messages),
      now - c.hoursAgo * 3600,
    );
  }
  db.close();
}

export type Seed = (work: string) => void;

/** Past conversation of the side list, `hoursAgo` hours old. */
export interface Conversation {
  title: string;
  hoursAgo: number;
  question: string;
  answer: string;
}

/** What a scene gives its instance: seeded sandbox, config.json sections, conversation history. */
export interface InstanceOptions {
  seed?: Seed;
  config?: Record<string, unknown>;
  conversations?: readonly Conversation[];
}

export interface Instance {
  stop(): Promise<void>;
}

/** Starts engine, tool host and main on a fresh root prepared per the scene options; everything stops if a start fails. */
export async function startInstance(scene: string, lang: Lang, o: InstanceOptions = {}): Promise<Instance> {
  prepare({ ...o, config: { i18n: { default_language: lang }, ...o.config } });
  const children: ChildProcess[] = [];
  const stopAll = async () => {
    await Promise.all(children.map(stop));
    cleanup();
  };
  try {
    const engine = path.join(import.meta.dirname, "engine.mts");
    const core = path.join(REPO, "apps", "core", "dist", "main.mjs");
    const engineLog = path.join(ROOT, "logs", "engine.jsonl");
    children.push(launch("engine", [process.execPath, engine, String(PORTS.engine), scene, lang, engineLog]));
    await waitHealthy(`http://127.0.0.1:${PORTS.engine}/health`, 15_000);
    const bootstrap = launch("main", [process.execPath, "--enable-source-maps", core], serviceEnv("main"));
    children.push(bootstrap);
    await waitHealthy(`${MAIN_URL}/api/me`);
    await bootstrapAccount(o.conversations ?? []);
    await stop(bootstrap);
    writeFileSync(path.join(ROOT, "mcp.json"), manifest(true));
    const host = path.join(REPO, "apps", "toolhost", "dist", "main.mjs");
    children.push(
      launch("toolhost", [process.execPath, "--enable-source-maps", host], serviceEnv("toolhost")),
    );
    await waitHealthy(`http://127.0.0.1:${PORTS.toolhost}/health`);
    children.push(launch("main", [process.execPath, "--enable-source-maps", core], serviceEnv("main")));
    await waitHealthy(`${MAIN_URL}/api/me`);
    const cookie = await login();
    const r = await fetch(`${MAIN_URL}/api/settings`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ memory_enabled: true, chat_workflow: "timeline" }),
    });
    if (!r.ok) throw new Error(`settings: ${r.status} ${await r.text()}`);
    await modelAnnounced(cookie);
  } catch (e) {
    await stopAll();
    throw e;
  }
  return { stop: stopAll };
}
