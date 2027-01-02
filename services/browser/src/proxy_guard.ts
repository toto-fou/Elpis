// SPDX-License-Identifier: MIT
/** services/browser/src/proxy_guard.ts — local HTTP relay for ALL browser traffic, and for it alone: each connection (http, CONNECT tunnel, WebSocket upgrade) is judged by `verify(host, port)`; the sandbox loopback is joined directly, the rest goes to the host relay (`upstream`), which resolves, judges and injects the secrets. */
import fs from "fs";
import http from "http";
import net from "net";
import type { Socket } from "net";
import { finished } from "stream";
import type { Duplex } from "stream";
import { noteFailure } from "./best-effort.ts";

/** Judgement of a destination: joined directly at `address`, handed to the host relay (`upstream`, with the `headers` of the local one), or refused with its `pattern`; `over`: called once the browser is done with it. */
export interface Verdict {
  ok: boolean;
  adresse?: string;
  upstream?: boolean;
  headers?: Record<string, string>;
  motif?: string;
  over?: () => void;
}

/** Judges a destination (host, port) of the browser. */
export type Verifier = (host: string, port: number) => Promise<Verdict>;

/** Host relay: unix socket and token of the sandbox; `onlySites`: nothing of the agent runs in the pages. */
interface Upstream {
  socket: string;
  token: string;
  onlySites?: () => Promise<boolean>;
}

/** Started local relay: its port on 127.0.0.1 and its closing (open connections cut). */
export interface Relay {
  port: number;
  close: () => Promise<void>;
}

/** Settings of the local relay; `upstream` is the host relay that gets the connections `verify` marks `upstream: true`. */
interface RelayOptions {
  verify: Verifier;
  log?: (message: string) => void;
  upstream?: Upstream;
}

/** Refusal of a tunnel by the host relay, with its raw reply. */
interface TunnelError extends Error {
  reply?: Buffer;
}

const _HOP_BY_HOP = new Set([
  "proxy-connection",
  "proxy-authorization",
  "connection",
  "keep-alive",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

/** Headers of an upstream reply to give the browser, from `rawHeaders` (`[name, value, name, value…]`): a repeated header stays repeated, since Node's `r.headers` joins repeats ("Negotiate, NTLM") and the browser then recognizes no `WWW-Authenticate` scheme and never sends credentials (endless 401 on an IIS/AD site). */
export function replyHeaders(raw: readonly string[] | null | undefined): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = Object.create(null);
  for (let i = 0; i + 1 < (raw || []).length; i += 2) {
    const k = String(raw![i]).toLowerCase();
    if (_HOP_BY_HOP.has(k)) continue;
    if (k in out) out[k] = ([] as string[]).concat(out[k]!, raw![i + 1]!);
    else out[k] = raw![i + 1]!;
  }
  return out;
}

// One upstream connection PER browser connection: Node's global agent shares connections between requests, so an authenticated connection (NTLM, Negotiate: identity belongs to the connection) would serve the next request from anywhere, even another session without credentials; without keep-alive (Node < 19) the NTLM handshake changed connection at each step and failed.
const _agents = new WeakMap<Socket, http.Agent>();
function _agentFor(socket: Socket): http.Agent {
  let agent = _agents.get(socket);
  if (!agent) {
    agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
    _agents.set(socket, agent);
    socket.once("close", () => agent!.destroy());
  }
  return agent;
}

function _hostPort(raw: unknown, defaultPort: number): { host: string; port: number } | null {
  const s = String(raw || "");
  const m = /^\[([^\]]+)\](?::(\d+))?$/.exec(s) || /^([^:]+)(?::(\d+))?$/.exec(s);
  if (!m) return null;
  const port = m[2] ? parseInt(m[2], 10) : defaultPort;
  if (!(port > 0 && port < 65536)) return null;
  return { host: m[1]!.toLowerCase(), port };
}

function _refusalPage(reason: string | undefined): string {
  const text =
    `Address refused by the browser policy: ${reason}. ` +
    "The browser reaches only http(s) sites allowed by the sandbox network profile and sites served inside the sandbox (localhost).";
  return `<!doctype html><meta charset="utf-8"><title>Address refused</title><p>${text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")}</p>`;
}

let last: Promise<string> = Promise.resolve("");
let next: Promise<string> | null = null;
/** Connections of this sandbox with their users, read one time after another: a connection is in any reading that starts after it. */
const connections = (): Promise<string> =>
  (next ??= Promise.allSettled([last]).then(() => {
    next = null;
    return (last = fs.promises.readFile("/proc/net/tcp", "latin1"));
  }));

/** Whether a connection to the relay comes from this very user, the browser: anything else in the sandbox would go out as it. */
async function isOurs(c: Socket): Promise<boolean> {
  const end = (port = 0): string => `0100007F:${port.toString(16).toUpperCase().padStart(4, "0")}`;
  const ends = ` ${end(c.remotePort)} ${end(c.localPort)} `;
  try {
    const line = (await connections()).split("\n").find((l) => l.includes(ends));
    return Number(line?.trim().split(/\s+/)[7]) === process.getuid!();
  } catch (e) {
    noteFailure("proxy_guard.owner", e);
    return false;
  }
}

const headerLines = (headers: Readonly<Record<string, string>>): string[] =>
  Object.entries(headers).map(([k, v]) => `${k}: ${v}`);

/** CONNECT tunnel opened by the host relay on the unix `socket`: the established socket, or a rejection carrying the raw reply of the relay (`e.reply`) when it refuses; it goes with `client`. */
function upstreamTunnel(
  client: Duplex,
  socket: string,
  target: string,
  headers: Readonly<Record<string, string>>,
): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = net.connect(socket);
    let buffer = Buffer.alloc(0);
    const fail = (e: Error) => {
      s.destroy();
      reject(e);
    };
    const read = (d: Buffer) => {
      buffer = Buffer.concat([buffer, d]);
      const headEnd = buffer.indexOf("\r\n\r\n");
      if (headEnd < 0) {
        if (buffer.length > 16384) fail(new Error("relay reply too long"));
        return;
      }
      s.off("data", read);
      s.off("error", fail);
      const rest = buffer.subarray(headEnd + 4);
      if (/^HTTP\/1\.[01] 200/.test(buffer.subarray(0, headEnd).toString("latin1"))) {
        if (rest.length) s.unshift(rest);
        return resolve(s);
      }
      s.destroy();
      reject(Object.assign(new Error("tunnel refused by the relay"), { reply: buffer }));
    };
    s.on("data", read);
    s.once("error", fail);
    client.once("close", () => fail(new Error("browser gone")));
    s.write([`CONNECT ${target} HTTP/1.1`, `Host: ${target}`, ...headerLines(headers), "", ""].join("\r\n"));
  });
}

/** Starts the relay on a free port of 127.0.0.1; resolves to its port and `close()`. */
export function startRelay({ verify, log = () => {}, upstream }: RelayOptions): Promise<Relay> {
  const server = http.createServer();
  /** Open connections (tunnels included), cut when the relay closes: whether each comes from the browser. */
  const openSockets = new Map<Duplex, Promise<boolean>>();

  async function judge(
    hp: { host: string; port: number } | null,
    client: Duplex | http.ServerResponse,
  ): Promise<Verdict> {
    const socket = client instanceof http.ServerResponse ? client.req.socket : client;
    if (!(await openSockets.get(socket))) return { ok: false, motif: "not asked by the browser" };
    if (!hp) return { ok: false, motif: "malformed address" };
    try {
      const v = await verify(hp.host, hp.port);
      if (v.over) finished(client, v.over);
      if (!v.upstream) return v;
      if (!upstream || !fs.existsSync(upstream.socket))
        return { ok: false, motif: "the Elpis server does not answer" };
      const headers = {
        "proxy-authorization": `Bearer ${upstream.token}`,
        "proxy-elpis-sites-only": (await upstream.onlySites?.()) ? "1" : "0",
      };
      return { ...v, headers };
    } catch (e) {
      noteFailure("proxy_guard.judge", e);
      return { ok: false, motif: "verification failed" };
    }
  }

  // Plain http requests (absolute form: GET http://host:port/path).
  // eslint-disable-next-line @typescript-eslint/no-misused-promises -- event listener: the judgement is awaited, no promise is rejected
  server.on("request", async (req, res) => {
    req.on("error", () => {}); // client gone during the judgement: nothing to do
    const target = URL.parse(req.url!);
    if (!target || target.protocol !== "http:") {
      res.writeHead(400, { "content-type": "text/plain; charset=utf-8" });
      return void res.end("Invalid proxy request.");
    }
    const hp = _hostPort(target.host, 80);
    const v = await judge(hp, res);
    if (!v.ok) {
      log(`refused http ${target.host}: ${v.motif}`);
      res.writeHead(403, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      return void res.end(_refusalPage(v.motif));
    }
    const headers: http.OutgoingHttpHeaders = {};
    for (const [k, val] of Object.entries(req.headers)) {
      if (!_HOP_BY_HOP.has(k.toLowerCase())) headers[k] = val;
    }
    Object.assign(headers, v.headers, { host: target.host });
    const destination = v.upstream
      ? { socketPath: upstream!.socket, path: target.href }
      : { host: v.adresse, port: hp!.port, path: target.pathname + target.search };
    const outgoing = http.request(
      {
        ...destination,
        method: req.method,
        headers,
        setHost: false,
        agent: _agentFor(req.socket),
      },
      (r) => {
        res.writeHead(r.statusCode || 502, r.statusMessage, replyHeaders(r.rawHeaders));
        r.pipe(res);
      },
    );
    outgoing.on("error", () => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
    // The browser gives up (tab closed, long stream cut): the upstream connection must not outlive it.
    res.on("close", () => {
      if (!outgoing.destroyed) outgoing.destroy();
    });
    req.pipe(outgoing);
  });

  // Tunnels (https, wss): CONNECT host:port.
  // eslint-disable-next-line @typescript-eslint/no-misused-promises -- event listener: the judgement is awaited, no promise is rejected
  server.on("connect", async (req, client, head) => {
    // BEFORE any await: during the event Node removes its own error listener from the socket, so a client drop while judging would bring the whole service down.
    client.on("error", () => client.destroy());
    const hp = _hostPort(req.url, 443);
    const v = await judge(hp, client);
    if (client.destroyed) return;
    if (!v.ok) {
      log(`refused tunnel ${req.url}: ${v.motif}`);
      client.end("HTTP/1.1 403 Forbidden\r\ncontent-length: 0\r\n\r\n");
      return;
    }
    if (v.upstream) {
      let s;
      try {
        s = await upstreamTunnel(
          client,
          upstream!.socket,
          `${hp!.host.includes(":") ? `[${hp!.host}]` : hp!.host}:${hp!.port}`,
          v.headers ?? {},
        );
      } catch (e) {
        if (!client.destroyed)
          client.end((e as TunnelError).reply || "HTTP/1.1 502 Bad Gateway\r\ncontent-length: 0\r\n\r\n");
        return;
      }
      if (client.destroyed) return void s.destroy();
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head && head.length) s.write(head);
      s.pipe(client);
      client.pipe(s);
      const closeTunnel = () => {
        s.destroy();
        client.destroy();
      };
      s.on("error", closeTunnel);
      client.on("error", closeTunnel);
      client.on("close", closeTunnel);
      s.on("close", closeTunnel);
      return;
    }
    const direct = net.connect(hp!.port, v.adresse!, () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head && head.length) direct.write(head);
      direct.pipe(client);
      client.pipe(direct);
    });
    const closeDirect = () => {
      direct.destroy();
      client.destroy();
    };
    direct.on("error", () => {
      try {
        client.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
      } catch (e) {
        noteFailure("proxy_guard.end", e);
        /* client already gone */
      }
      closeDirect();
    });
    client.on("error", closeDirect);
  });

  // ws:// without tunnel: upgrade in absolute form.
  // eslint-disable-next-line @typescript-eslint/no-misused-promises -- event listener: the judgement is awaited, no promise is rejected
  server.on("upgrade", async (req, client, head) => {
    client.on("error", () => client.destroy()); // before any await (see CONNECT)
    const target = URL.parse(req.url!);
    const hp = target ? _hostPort(target.host, 80) : null;
    const v = await judge(hp, client);
    if (client.destroyed) return;
    if (!v.ok) {
      client.end("HTTP/1.1 403 Forbidden\r\ncontent-length: 0\r\n\r\n");
      return;
    }
    const relayed = Boolean(v.upstream);
    const open = (fn: () => void) =>
      relayed ? net.connect(upstream!.socket, fn) : net.connect(hp!.port, v.adresse!, fn);
    const upstreamWs = open(() => {
      const lines = [`${req.method} ${relayed ? target!.href : target!.pathname + target!.search} HTTP/1.1`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const k = req.rawHeaders[i]!;
        if (/^proxy-/i.test(k)) continue;
        lines.push(`${k}: ${req.rawHeaders[i + 1]}`);
      }
      lines.push(...headerLines(v.headers ?? {}));
      upstreamWs.write(lines.join("\r\n") + "\r\n\r\n");
      if (head && head.length) upstreamWs.write(head);
      upstreamWs.pipe(client);
      client.pipe(upstreamWs);
    });
    const closeBoth = () => {
      upstreamWs.destroy();
      client.destroy();
    };
    upstreamWs.on("error", closeBoth);
    client.on("error", closeBoth);
  });

  server.on("clientError", (_e, s) => {
    try {
      s.end("HTTP/1.1 400 Bad Request\r\n\r\n");
    } catch (e) {
      noteFailure("proxy_guard.end", e);
      /* socket already closed */
    }
  });
  server.on("connection", (c) => {
    const ours = isOurs(c);
    openSockets.set(c, ours);
    c.once("close", () => openSockets.delete(c));
    void ours.then((yes) => yes || c.destroy());
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      resolve({
        port: (server.address() as net.AddressInfo).port,
        close: () =>
          new Promise((r) => {
            server.close(() => r());
            for (const c of openSockets.keys()) c.destroy();
          }),
      });
    });
  });
}
