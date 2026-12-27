// SPDX-License-Identifier: MIT
/** apps/core/src/web-preview/server.ts — listener of the editor's web preview, on its own port so that a previewed page has its own origin, apart from Elpis: HTTP and WebSocket relayed as they are to a server of the account's sandbox, through a tunnel of the tool host. */
import { Agent, createServer, request as httpRequest } from "node:http";
import type { ClientRequest, IncomingMessage, Server, ServerResponse } from "node:http";
import { request as httpsRequest } from "node:https";
import type { Duplex } from "node:stream";

import { valeurCookie } from "@elpis/auth";
import { warnThrottled } from "@elpis/common";
import type { Translate } from "@elpis/i18n";

import { pageLanguage, serverTexts } from "../language";
import { escapeHtml } from "../web/html";
import type { Grant, Grants } from "./grants";
import { pagePolicy, replyHeaders, requestHeaders } from "./headers";
import type { HeaderContext, PageNetwork } from "./headers";

/** Paths of Elpis on the preview's origin; everything else belongs to the previewed server. */
export const CLAIM_PATH = "/__elpis/claim";
const COOKIE = "elpis_preview";
const SWEEP_MS = 30_000;
const LAST_FRAMES_MS = 10_000;
const IDLE_CONNECTION_MS = 30_000;
/** Kept for the browser to say whose data it holds, long after the grant itself. */
const COOKIE_MAX_AGE_S = 30 * 86_400;
const TICKET_MAX_BYTES = 200;
/** Per account, whatever its ports: with the connections kept, below the 96 tunnels a sandbox accepts. */
const MAX_REQUESTS = 32;
const MAX_WEBSOCKETS = 32;
const MAX_KEPT_PER_SERVER = 6;

/** The tool host an account's sandbox runs on, and the proofs it asks for. */
export interface TunnelHost {
  readonly url: string;
  readonly headers: Record<string, string>;
}

export interface PreviewDeps {
  readonly grants: Grants;
  /** Throws when the account has no host or is suspended. */
  readonly host: (uid: number) => Promise<TunnelHost>;
  readonly network: (uid: number) => Promise<PageNetwork>;
  /** Cookies of Elpis on this host name. */
  readonly isReserved: (cookie: string) => boolean;
}

class NoServer extends Error {}

/** Raw connection to `localhost:port` of the account's sandbox. */
async function openTunnel(host: TunnelHost, port: number): Promise<Duplex> {
  const url = new URL(host.url);
  return new Promise((resolve, reject) => {
    const req = (url.protocol === "https:" ? httpsRequest : httpRequest)({
      host: url.hostname.replace(/^\[(.*)\]$/u, "$1"),
      port: url.port,
      method: "CONNECT",
      path: `localhost:${port}`,
      headers: host.headers,
      agent: false,
      timeout: 15_000,
    });
    req.once("connect", (res, socket, head) => {
      if (res.statusCode === 200) {
        socket.setTimeout(0);
        if (head.length > 0) socket.unshift(head);
        return resolve(socket);
      }
      socket.destroy();
      reject(res.statusCode === 502 ? new NoServer() : new Error(`tool host answered ${res.statusCode}`));
    });
    // A host without the tunnel (an older one) answers as to any request.
    req.once("response", (res) => {
      res.destroy();
      reject(new Error(`tool host answered ${res.statusCode}`));
    });
    req.once("timeout", () => req.destroy(new Error("tool host silent")));
    req.once("error", reject);
    req.end();
  });
}

/** Connections to one server of one account, kept between requests. */
class TunnelAgent extends Agent {
  private readonly connect: () => Promise<Duplex>;

  constructor(connect: () => Promise<Duplex>) {
    super({ keepAlive: true, maxFreeSockets: MAX_KEPT_PER_SERVER, timeout: IDLE_CONNECTION_MS });
    this.connect = connect;
  }

  override createConnection(_o: unknown, done?: (e: Error | null, s: Duplex) => void): undefined {
    this.connect().then(
      (s) => done?.(null, s),
      (e: unknown) => done?.(e as Error, undefined as unknown as Duplex),
    );
  }
}

/** Short page of Elpis in place of the server's; `retry`: it asks again until the server answers. */
function notice(
  res: ServerResponse,
  status: number,
  title: string,
  text: string,
  embedder: string,
  retry = false,
): void {
  if (res.headersSent) return void res.destroy();
  res.writeHead(status, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; frame-ancestors ${embedder}`,
  });
  res.end(
    "<!doctype html><meta charset='utf-8'>" +
      (retry ? "<meta http-equiv='refresh' content='2'>" : "") +
      `<title>${escapeHtml(title)}</title><style>:root{color-scheme:light dark}body{margin:0;min-height:100vh;` +
      "display:grid;place-content:center;font:14px/1.6 system-ui,sans-serif;text-align:center}" +
      "div{max-width:420px;padding:24px}p{margin:6px 0 0;opacity:.7}</style>" +
      `<div><b>${escapeHtml(title)}</b><p>${escapeHtml(text)}</p></div>`,
  );
}

const texts = (req: IncomingMessage): Translate => serverTexts(pageLanguage(req.headers.cookie));

/** A page or frame is asked for, not one of its files; over plain HTTP the browser only says it in `Accept`. */
function isPage(req: IncomingMessage): boolean {
  const dest = req.headers["sec-fetch-dest"];
  return (
    req.method === "GET" &&
    (dest === undefined
      ? (req.headers.accept ?? "").startsWith("text/html")
      : ["document", "iframe"].includes(String(dest)))
  );
}

/** Refusal of an upgrade: the socket is closed even when the client keeps its side open. */
function refuseUpgrade(socket: Duplex, status: string): void {
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`, () => socket.destroy());
}

/** At most `max` at once per account, the next ones in turn. */
class Turns {
  private readonly accounts = new Map<number, { running: number; waiting: Set<() => void> }>();
  private readonly max: number;

  constructor(max: number) {
    this.max = max;
  }

  /** Runs now or in its turn; returns what gives up the wait. */
  take(uid: number, run: () => void): () => void {
    const a = this.accounts.get(uid) ?? { running: 0, waiting: new Set() };
    this.accounts.set(uid, a);
    if (a.running < this.max) {
      a.running++;
      run();
    } else a.waiting.add(run);
    return () => void a.waiting.delete(run);
  }

  release(uid: number): void {
    const a = this.accounts.get(uid);
    if (a === undefined) return;
    const [next] = a.waiting;
    if (next !== undefined) {
      a.waiting.delete(next);
      next();
    } else if (--a.running === 0) this.accounts.delete(uid);
  }
}

export function createPreviewServer(deps: PreviewDeps): Server {
  const { grants } = deps;
  const agents = new Map<string, { agent: TunnelAgent; used: number }>();
  const turns = new Turns(MAX_REQUESTS);
  const webSockets = new Map<number, number>();
  const networks = new Map<number, { value: Promise<PageNetwork>; until: number }>();

  function agentOf(uid: number, port: number): TunnelAgent {
    const key = `${uid}:${port}`;
    let a = agents.get(key);
    if (a === undefined) {
      a = { agent: new TunnelAgent(async () => openTunnel(await deps.host(uid), port)), used: 0 };
      agents.set(key, a);
    }
    a.used = Date.now();
    return a.agent;
  }

  /** Network profile of the account, read again every 10 s. */
  function networkOf(uid: number): Promise<PageNetwork> {
    const known = networks.get(uid);
    if (known !== undefined && known.until > Date.now()) return known.value;
    const value = deps.network(uid);
    networks.set(uid, { value, until: Date.now() + 10_000 });
    value.catch(() => networks.delete(uid));
    return value;
  }

  function heldId(req: IncomingMessage): string {
    return (
      valeurCookie(req.headers.cookie, `__Host-${COOKIE}`) ?? valeurCookie(req.headers.cookie, COOKIE) ?? ""
    );
  }

  async function grantOf(req: IncomingMessage): Promise<Grant | null> {
    const id = heldId(req);
    const g = grants.get(id);
    if (g === undefined) return null;
    if (await g.isValid()) return g;
    grants.end(id);
    return null;
  }

  const contextOf = (g: Grant): HeaderContext => ({
    port: g.target.port,
    origin: g.target.origin,
    isReserved: (c) => c === COOKIE || c === `__Host-${COOKIE}` || deps.isReserved(c),
  });

  /** Ticket turned into the preview's cookie, at the request of the Elpis page alone: a link sent to someone else opens nothing. */
  async function claim(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const t = texts(req);
    // Opened in a tab, to accept the certificate of this address.
    if (req.method === "GET")
      return notice(res, 200, t("pages:preview.reached.title"), t("pages:preview.reached.text"), "'none'");
    res.setHeader("connection", "close");
    let ticket = "";
    if (req.method === "POST")
      for await (const chunk of req) {
        ticket += String(chunk);
        if (ticket.length > TICKET_MAX_BYTES) break;
      }
    const page = req.headers.origin ?? "";
    const done = grants.exchange(ticket, heldId(req), page);
    const isAllowed = (origin: string): boolean => origin === done?.target.embedder;
    if (done === null || !isAllowed(page))
      return void res.writeHead(403, { "cache-control": "no-store" }).end();
    const secure = done.target.origin.startsWith("https:");
    res.writeHead(204, {
      "access-control-allow-origin": page,
      "access-control-allow-credentials": "true",
      "set-cookie":
        `${secure ? "__Host-" : ""}${COOKIE}=${done.id}; Path=/; Max-Age=${COOKIE_MAX_AGE_S}; HttpOnly; SameSite=Lax` +
        (secure ? "; Secure" : ""),
      "cache-control": "no-store",
      ...(done.otherAccount ? { "clear-site-data": '"cache", "storage"' } : {}),
    });
    res.end();
  }

  function fail(req: IncomingMessage, res: ServerResponse, g: Grant, e: unknown): void {
    const t = texts(req);
    const { port, embedder } = g.target;
    if (e instanceof NoServer)
      return notice(
        res,
        502,
        t("pages:preview.no_server.title", { port }),
        t("pages:preview.no_server.text"),
        embedder,
        isPage(req),
      );
    warnThrottled("[preview] server of the sandbox not reached", e);
    notice(res, 502, t("pages:preview.unreachable.title"), t("pages:preview.unreachable.text"), embedder);
  }

  function relay(req: IncomingMessage, res: ServerResponse, g: Grant, policy: string, again: boolean): void {
    const context = contextOf(g);
    const { uid, port } = g.target;
    const agent = agentOf(uid, port);
    const repeatable = req.method === "GET" || req.method === "HEAD";
    const upstream: ClientRequest = httpRequest({
      // A kept connection may close under a request that must not be sent twice: that one gets its own.
      ...(repeatable ? { agent } : { createConnection: (o, done) => agent.createConnection(o, done) }),
      method: req.method,
      path: req.url,
      headers: requestHeaders(req.rawHeaders, context),
      setDefaultHeaders: false,
    });
    let settled = false;
    const forget = g.onEnd(() => res.destroy());
    let freed = false;
    // On the error too: without a connection, Node never tells the close of a request that has no agent.
    const free = (): void => {
      if (freed) return;
      freed = true;
      forget();
      turns.release(uid);
    };
    const leave = (): void => void upstream.destroy();
    res.once("close", leave);
    upstream.once("response", (r) => {
      settled = true;
      try {
        // Without the text of the status, which Node refuses only after having kept it.
        res.writeHead(r.statusCode ?? 502, replyHeaders(r.rawHeaders, context, policy));
      } catch (e) {
        r.destroy();
        return fail(req, res, g, e);
      }
      r.pipe(res);
      r.once("error", () => res.destroy());
    });
    upstream.on("error", (e: NodeJS.ErrnoException) => {
      free();
      if (settled || res.destroyed) return;
      settled = true;
      if (again && repeatable && upstream.reusedSocket) {
        res.off("close", leave);
        enter(req, res, g, policy, false);
      } else fail(req, res, g, e);
    });
    upstream.once("close", () => {
      free();
      // Nothing usable came, such as an upgrade nobody asked for.
      if (!settled && !res.destroyed) fail(req, res, g, new Error("no reply"));
    });
    req.pipe(upstream);
  }

  /** Relays in its turn, unless the browser left meanwhile. */
  function enter(req: IncomingMessage, res: ServerResponse, g: Grant, policy: string, again: boolean): void {
    if (res.destroyed) return;
    res.once(
      "close",
      turns.take(g.target.uid, () => relay(req, res, g, policy, again)),
    );
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = (req.url ?? "").split("?", 1)[0];
    if (path === CLAIM_PATH) return claim(req, res);
    const g = await grantOf(req);
    if (g === null || !(req.url ?? "").startsWith("/")) {
      const t = texts(req);
      res.setHeader("connection", "close");
      return notice(res, 403, t("pages:preview.expired.title"), t("pages:preview.expired.text"), "*");
    }
    // A service worker would outlive this preview and answer for the next server shown at this origin.
    if (req.headers["service-worker"] !== undefined) return void res.writeHead(403).end();
    const policy = pagePolicy(g.target.embedder, await networkOf(g.target.uid));
    enter(req, res, g, policy, true);
  }

  async function upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    const g = await grantOf(req);
    // A WebSocket ignores CORS: only the previewed page may open one with the cookie.
    if (g === null || req.headers.origin !== g.target.origin) return refuseUpgrade(socket, "403 Forbidden");
    const { uid, port } = g.target;
    const open = webSockets.get(uid) ?? 0;
    if (open >= MAX_WEBSOCKETS) return refuseUpgrade(socket, "503 Service Unavailable");
    webSockets.set(uid, open + 1);
    const agent = agentOf(uid, port);
    const upstream = httpRequest({
      createConnection: (o, done) => agent.createConnection(o, done),
      path: req.url,
      headers: requestHeaders(req.rawHeaders, contextOf(g), true),
      setDefaultHeaders: false,
    });
    const forget = g.onEnd(() => socket.destroy());
    const closed = (): void => {
      forget();
      upstream.destroy();
      const left = (webSockets.get(uid) ?? 1) - 1;
      if (left > 0) webSockets.set(uid, left);
      else webSockets.delete(uid);
    };
    if (socket.destroyed) closed();
    else socket.once("close", closed);
    const refuse = (): void => refuseUpgrade(socket, "502 Bad Gateway");
    upstream.once("error", refuse);
    upstream.once("response", (r) => {
      r.destroy();
      refuse();
    });
    upstream.once("upgrade", (r, remote, first) => {
      const raw = replyHeaders(r.rawHeaders, contextOf(g), "default-src 'none'");
      let lines = "HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n";
      for (let i = 0; i < raw.length; i += 2) lines += `${raw[i]}: ${raw[i + 1]}\r\n`;
      socket.write(`${lines}\r\n`, "latin1");
      if (first.length > 0) socket.write(first);
      if (head.length > 0) remote.write(head);
      remote.on("error", () => remote.destroy());
      // Ended normally: the last frames still have to reach the browser.
      remote.once("close", () => {
        if (remote.readableEnded) req.socket.setTimeout(LAST_FRAMES_MS, () => socket.destroy());
        else socket.destroy();
      });
      socket.once("close", () => remote.destroy());
      remote.pipe(socket).pipe(remote);
    });
    upstream.end();
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((e: unknown) => {
      warnThrottled("[preview] request refused", e);
      if (res.headersSent) res.destroy();
      else res.writeHead(502, { "cache-control": "no-store" }).end();
    });
  });
  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on("error", () => socket.destroy());
    upgrade(req, socket, head).catch((e: unknown) => {
      warnThrottled("[preview] WebSocket refused", e);
      socket.destroy();
    });
  });
  // Uploads to a development server may last; headers alone keep a bound.
  server.requestTimeout = 0;
  const sweep = setInterval(() => {
    grants.sweep().catch((e: unknown) => warnThrottled("[preview] sessions not checked", e));
    for (const [key, a] of agents)
      if (Date.now() - a.used > 5 * 60_000 && Object.keys(a.agent.sockets).length === 0) {
        a.agent.destroy();
        agents.delete(key);
      }
    for (const [uid, n] of networks) if (n.until < Date.now()) networks.delete(uid);
  }, SWEEP_MS);
  sweep.unref();
  server.once("close", () => {
    clearInterval(sweep);
    for (const { agent } of agents.values()) agent.destroy();
  });
  return server;
}
