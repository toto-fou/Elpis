// SPDX-License-Identifier: MIT
/** services/browser/test/helpers/service.ts — real browser service of the integration tests: temporary folder, unix socket and token as in the sandbox. */
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { text as consumeText } from "node:stream/consumers";
import { fileURLToPath, pathToFileURL } from "node:url";

import type { BrowserType } from "playwright";

const SERVICE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
// Sandbox agent: writes the account's files for the service, here under `<folder>/work`.
const AGENT = path.join(SERVICE, "..", "sandbox-agent", "server.py");
// Built service (npm run build:browser): the one the sandbox launches.
export const SERVICE_BUNDLE = path.join(SERVICE, "dist", "main.mjs");

/** JSON body of a reply whose shape the test does not specify. */
export interface JsonBody {
  readonly [key: string]: unknown;
}

/** Reply of the service: status, JSON body read as `T` (null when the reply is not JSON), text and headers. */
export interface Reply<T = JsonBody> {
  status: number;
  body: T;
  text: string;
  headers: http.IncomingHttpHeaders;
}

/** Body (sent as JSON except for GET) and headers of a request. */
export interface RequestOptions {
  body?: unknown;
  headers?: http.OutgoingHttpHeaders;
}

/** Started service; `T`: shape of the JSON bodies the test reads, adjustable on each call. */
export interface Service<T = JsonBody> {
  folder: string;
  socket: string;
  token: string;
  pid: number;
  /** Process of the sandbox agent. */
  agent: number;
  /** Content of a file of the account, by the `/work/…` path the service returns. */
  file: (filePath: string) => Buffer;
  log: () => string;
  post: <U = T>(route: string, body?: unknown) => Promise<Reply<U>>;
  get: <U = T>(route: string) => Promise<Reply<U>>;
  raw: <U = T>(method: string, route: string, options?: RequestOptions) => Promise<Reply<U>>;
  stop: () => Promise<void>;
}

/** TCP port of a listening server. */
export function portOf(server: net.Server): number {
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error(`no TCP address: ${address}`);
  return address.port;
}

export async function freePort(): Promise<number> {
  const srv = net.createServer();
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const port = portOf(srv);
  await new Promise((r) => srv.close(r));
  return port;
}

// Reason to skip a test: service dependencies or Chromium headless shell missing; false when it can run, any other launch error propagates.
export async function skipReason(): Promise<string | false> {
  if (!fs.existsSync(path.join(SERVICE, "node_modules", "playwright")))
    return "service dependencies missing (npm ci)";
  if (!fs.existsSync(SERVICE_BUNDLE))
    throw new Error(`${SERVICE_BUNDLE} missing: build the service first (npm run build:browser)`);
  const { chromium }: { chromium: BrowserType } = await import(
    pathToFileURL(path.join(SERVICE, "node_modules", "playwright", "index.mjs")).href
  );
  try {
    await (await chromium.launch({ headless: true })).close();
    return false;
  } catch (e) {
    const message = typeof e === "object" && e !== null && "message" in e ? e.message : undefined;
    if (/Executable doesn't exist/.test(String(message)))
      return "Chromium headless shell missing (PLAYWRIGHT_BROWSERS_PATH)";
    throw e;
  }
}

// HTTP request to the service through its socket: status, JSON body (null otherwise), text and headers.
export function socketRequest<T = JsonBody>(
  socket: string,
  method: string,
  route: string,
  { body, headers = {} }: RequestOptions = {},
): Promise<Reply<T>> {
  return new Promise((resolve, reject) => {
    const payload = method === "GET" ? null : JSON.stringify(body ?? {});
    const rq = http.request(
      {
        socketPath: socket,
        path: route,
        method,
        headers: {
          host: "browser",
          ...(payload === null ? {} : { "Content-Type": "application/json" }),
          ...headers,
        },
      },
      (r) => {
        consumeText(r).then((text) => {
          let json: unknown = null;
          try {
            json = JSON.parse(text);
          } catch (e) {
            if (!(e instanceof SyntaxError)) throw e; // non-JSON body stays null
          }
          // Shape announced by the test (`T`), not checked: the only conversion of the body.
          resolve({ status: r.statusCode ?? 0, body: json as T, text, headers: r.headers });
        }, reject);
      },
    );
    rq.on("error", reject);
    rq.end(payload ?? undefined);
  });
}

// Service started and ready (/health) in a temporary folder (its current folder), with the sandbox agent: JSON calls, log and stop (folder removed).
export async function startService<T = JsonBody>({
  env = {},
  token = crypto.randomBytes(16).toString("hex"),
}: { env?: Record<string, string>; token?: string } = {}): Promise<Service<T>> {
  const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "elpis-pw-essai-")));
  const socket = path.join(folder, "browser.sock");
  let log = "";
  const auth = { Authorization: `Bearer ${token}` };
  const work = path.join(folder, "work");
  const agentSocket = path.join(folder, "agent.sock");
  fs.mkdirSync(work);
  const agent = spawn("python3", ["-I", "-S", AGENT, "--root", work, "--socket", agentSocket], {
    stdio: "ignore",
  });
  const child = spawn(process.execPath, [SERVICE_BUNDLE], {
    cwd: folder,
    stdio: ["pipe", "pipe", "pipe"],
    env: {
      ...process.env,
      FIREFOX_SERVICE_SOCKET: socket,
      BROWSER_RELAY_SOCKET: path.join(folder, "relais-absent.sock"),
      ELPIS_AGENT_SOCKET: agentSocket,
      ...env,
    },
  });
  child.stdin.end(`${token}\n`);
  child.stdout.on("data", (d: Buffer) => {
    log += d;
  });
  child.stderr.on("data", (d: Buffer) => {
    log += d;
  });
  const call = <U>(method: string, route: string, body?: unknown) =>
    socketRequest<U>(socket, method, route, { body, headers: auth });
  const stop = async () => {
    agent.kill();
    if (child.exitCode === null) {
      child.kill("SIGTERM");
      await new Promise<void>((r) => {
        const t = setTimeout(r, 8000);
        child.on("exit", () => {
          clearTimeout(t);
          r();
        });
      });
      try {
        child.kill("SIGKILL");
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ESRCH") throw e; // already stopped
      }
    }
    fs.rmSync(folder, { recursive: true, force: true });
  };
  const deadline = Date.now() + 20000;
  for (;;) {
    if (child.exitCode !== null) {
      await stop();
      throw new Error(`service stopped (${child.exitCode}): ${log}`);
    }
    try {
      if ((await call<JsonBody | null>("GET", "/health")).body?.ok) break;
      // eslint-disable-next-line elpis/no-silent-failure -- service not listening yet
    } catch {
      /* service not listening yet */
    }
    if (Date.now() > deadline) {
      await stop();
      throw new Error(`service silent after 20 s: ${log}`);
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return {
    folder,
    socket,
    token,
    pid: child.pid ?? 0,
    agent: agent.pid ?? 0,
    file: (filePath) => fs.readFileSync(path.join(folder, filePath)),
    log: () => log,
    post: <U = T>(route: string, body?: unknown) => call<U>("POST", route, body),
    get: <U = T>(route: string) => call<U>("GET", route),
    raw: <U = T>(method: string, route: string, options?: RequestOptions) =>
      socketRequest<U>(socket, method, route, options),
    stop,
  };
}

/** Service and a local site its tests open: the address of the site, and the stop of both. */
export async function startWithSite<T = JsonBody>(
  handler: http.RequestListener,
): Promise<{ service: Service<T>; base: string; stop: () => Promise<void> }> {
  const service = await startService<T>();
  const site = http.createServer(handler);
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
  const stop = async () => {
    await service.stop();
    site.closeAllConnections();
    await new Promise((r) => site.close(r));
  };
  return { service, base: `http://127.0.0.1:${portOf(site)}`, stop };
}
