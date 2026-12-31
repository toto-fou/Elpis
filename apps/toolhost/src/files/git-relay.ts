// SPDX-License-Identifier: MIT
/** apps/toolhost/src/files/git-relay.ts — authenticating Git relay: one socket per process in `<SANDBOX_DIR>/.elpis-relay`, one ticket per operation, only the Git smart HTTP of the ticket's repository goes through, the credential never enters the sandbox. */
import { randomBytes, X509Certificate } from "node:crypto";
import {
  chmodSync,
  closeSync,
  constants,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  unlinkSync,
} from "node:fs";
import { createServer as createHttpServer } from "node:http";
import type { IncomingMessage, Server as HttpServer, ServerResponse } from "node:http";
import { createServer } from "node:net";
import type { Server, Socket } from "node:net";
import path from "node:path";
import { Readable } from "node:stream";
import { createSecureContext, getCACertificates, rootCertificates } from "node:tls";
import type { SecureContext } from "node:tls";

import {
  bestEffort,
  hostname,
  integerFromText,
  isErrno,
  journalDe,
  port,
  safeSlice,
  trimEndChars,
  urlsplit,
  warnNameOnly,
  warnThrottled,
  warnUnlessMissing,
} from "@elpis/common";
import type { SplitUrl } from "@elpis/common";
import { O_PATH } from "@elpis/security";
import type { Agent, Dispatcher } from "undici";

import { discardBody } from "./agent";
import { agentEpingle } from "@elpis/http";
import { parseRepoUrl } from "@elpis/sandbox/shared";
import type { EgressVerdict } from "@elpis/sandbox/shared";

export const UPLOAD = "git-upload-pack";
export const RECEIVE = "git-receive-pack";

/** Bounds and times of the relay; tests tune them. */
export const relaySettings = {
  /** Start of a push read before it is relayed (commands). */
  maxCommandBytes: 1 << 20,
  /** Requests served at the same time, per ticket. */
  maxTicketConnections: 8,
  /** Connections open at the same time, every ticket. */
  maxConnections: 64,
  /** Time to present the ticket (seconds, in all). */
  preambleS: 5.0,
  /** Reading of the request (seconds, per read). */
  readS: 60,
};

const PREAMBLE = /^ELPIS-RELAY\/1 ([A-Za-z0-9_-]{20,128})\r\n$/u;
const REQUEST_HEADERS: ReadonlySet<string> = new Set([
  "accept",
  "accept-encoding",
  "accept-language",
  "content-type",
  "content-encoding",
  "git-protocol",
  "user-agent",
  "pragma",
]);
const RESPONSE_HEADERS: ReadonlySet<string> = new Set([
  "content-type",
  "content-encoding",
  "content-length",
  "cache-control",
  "expires",
  "pragma",
  "www-authenticate",
]);
const O_CLOEXEC = 0o2000000;

/** Judge of the repository of a ticket; `joined`: on the addresses it already joined, without a name lookup. */
export type TicketGuard = (joined?: readonly string[]) => Promise<EgressVerdict>;

interface Ticket {
  /** `https://host[:port]`. */
  readonly upstream: string;
  /** "/org/repo", without ".git" nor a final "/". */
  readonly repo: string;
  readonly service: string;
  readonly refs: ReadonlySet<string>;
  /** Value of Authorization, or "". */
  readonly auth: string;
  /** Judge asked again at each request; connections go to its last addresses only. */
  readonly guard: TicketGuard;
  addresses: readonly string[];
  /** Nothing leaves after it; past as soon as the command ends. */
  deadline: number;
  readonly refusals: string[];
  actives: number;
  /** TYPED credentials: sent only after the upstream asks for them (401), as git does. */
  readonly authOnChallenge: boolean;
  challenged: boolean;
  /** Connections to the upstream, kept for the requests of the operation. */
  agent?: Agent;
}

const tickets = new Map<string, Ticket>();

function now(): number {
  return performance.now() / 1000;
}

function addTicket(t: Ticket): string {
  const ticketId = randomBytes(32).toString("base64url");
  const m = now();
  for (const [k, v] of tickets) if (v.deadline < m) tickets.delete(k);
  tickets.set(ticketId, t);
  return ticketId;
}

/** Addresses a ticket may join now, `joined` judged in place of those of its name; throws the refusal told to git. */
async function allowedAddresses(t: Ticket, joined?: readonly string[]): Promise<readonly string[]> {
  const v = await t.guard(joined);
  if (!v.ok) throw refused(v.reason);
  if (t.deadline < now()) throw refused("the operation is over");
  return v.addresses;
}

/** Operations judged again: one that is no longer allowed loses its connections to the server, and git is told why; while the core is silent about the accounts, those open last until their deadline. */
export async function reviewTickets(): Promise<void> {
  for (const t of [...tickets.values()].filter((x) => x.agent !== undefined))
    await allowedAddresses(t, t.addresses).catch((e: unknown) => {
      if (!(e instanceof Refusal)) return void warnNameOnly("[git-relay] not judged again", e);
      void t.agent?.destroy(e);
      delete t.agent;
    });
}

/** The valid ticket, one more request counted; `null` when it is unknown, over or at its limit. */
function enter(ticketId: string): Ticket | null {
  const t = tickets.get(ticketId);
  if (t === undefined || t.deadline < now() || t.actives >= relaySettings.maxTicketConnections) return null;
  t.actives++;
  return t;
}

/** Address of the REPOSITORY that the upstream redirects to, fit to be shown (neither credentials nor query, without the protocol part). */
export function displayUrl(url: string, upstream = ""): string {
  try {
    let p: SplitUrl = urlsplit(url);
    if (!p.scheme) p = urlsplit(trimEndChars(upstream, "/") + "/" + url.replace(/^\/+/u, ""));
    const urlPath = p.path.replace(/\/(info\/refs|git-upload-pack|git-receive-pack)$/u, "");
    let host = hostname(p) ?? "";
    host = host.includes(":") ? `[${host}]` : host;
    const n = port(p);
    return safeSlice(`${p.scheme}://${host}${n ? `:${n}` : ""}${urlPath}`, 0, 200);
  } catch (e) {
    warnNameOnly("[git-relay] url not shortened for the log", e);
    return "?";
  }
}

function isRepoPath(urlPath: string, repo: string, suffix: string): boolean {
  return urlPath === repo + suffix || urlPath === repo + ".git" + suffix;
}

class Refusal extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const refused = (reason: string): Refusal => new Refusal(403, `Git relay: repository refused (${reason})`);

/** Length of a pkt-line as git reads it: four hex digits, `null` otherwise. */
export function pktLineLength(raw: Buffer): number | null {
  const s = raw.toString("latin1");
  return /^[0-9a-fA-F]{4}$/u.test(s) ? parseInt(s, 16) : null;
}

/** Start of a `git-receive-pack` read to the end of its commands: each updated ref must be allowed, none deleted; then given back as it was. */
export async function readPushCommands(
  body: AsyncIterable<Uint8Array>,
  allowedRefs: ReadonlySet<string>,
): Promise<AsyncGenerator<Buffer>> {
  const it = body[Symbol.asyncIterator]();
  let buffer = Buffer.alloc(0);
  const fill = async (n: number): Promise<void> => {
    while (buffer.length < n) {
      const r = await it.next();
      if (r.done) throw new Refusal(400, "Git relay: truncated push body");
      buffer = Buffer.concat([buffer, r.value]);
    }
  };
  let pos = 0;
  for (;;) {
    await fill(pos + 4);
    const n = pktLineLength(buffer.subarray(pos, pos + 4));
    if (n === null) throw new Refusal(400, "Git relay: malformed push");
    if (n === 0) break;
    if (n < 5 || pos + n > relaySettings.maxCommandBytes) throw new Refusal(400, "Git relay: malformed push");
    await fill(pos + n);
    let line = buffer.subarray(pos + 4, pos + n);
    const nul = line.indexOf(0);
    if (nul >= 0) line = line.subarray(0, nul);
    let end = line.length;
    while (end > 0 && line[end - 1] === 0x0a) end--;
    line = line.subarray(0, end);
    pos += n;
    if (line.subarray(0, 8).toString("latin1") === "shallow ") continue;
    const parts = splitOn(line, 0x20);
    if (parts.length !== 3) throw new Refusal(400, "Git relay: signed or malformed push, not relayed");
    const ref = new TextDecoder("utf-8").decode(parts[2]);
    if (!(parts[1] as Buffer).some((o) => o !== 0x30))
      throw new Refusal(403, `Git relay: deletion of ${ref} refused`);
    if (!allowedRefs.has(ref))
      throw new Refusal(403, `Git relay: push to ${ref} is outside the authorized operation`);
  }
  const head = buffer;
  return (async function* () {
    yield head;
    for (let r = await it.next(); !r.done; r = await it.next()) yield Buffer.from(r.value);
  })();
}

function splitOn(b: Buffer, sep: number): Buffer[] {
  const parts: Buffer[] = [];
  let head = 0;
  for (let i = b.indexOf(sep); i >= 0; i = b.indexOf(sep, head)) {
    parts.push(b.subarray(head, i));
    head = i + 1;
  }
  parts.push(b.subarray(head));
  return parts;
}

const CAPATH_NAME = /^[0-9a-f]{8}\.\d+$/u;
const contexts = new Map<string, SecureContext>();

/** Name of the error raised by a failed file read. */
function osErrorName(e: unknown): string {
  const code = (e as { code?: unknown } | null)?.code;
  if (code === "ENOENT") return "FileNotFoundError";
  if (code === "EACCES" || code === "EPERM") return "PermissionError";
  if (code === "EISDIR") return "IsADirectoryError";
  return "OSError";
}

/** Certificate of an OpenSSL `TRUSTED CERTIFICATE` block: the DER SEQUENCE of the certificate, without the trust settings that follow it. */
function fromTrusted(block: string): string | null {
  const der = Buffer.from(block.replace(/-----[^-]+-----|\s/gu, ""), "base64");
  if (der[0] !== 0x30 || der.length < 2) return null;
  let length = der[1] as number;
  let headerSize = 2;
  if (length & 0x80) {
    const n = length & 0x7f;
    if (n < 1 || n > 4 || der.length < 2 + n) return null;
    length = der.subarray(2, 2 + n).reduce((acc, o) => acc * 256 + o, 0);
    headerSize = 2 + n;
  }
  if (headerSize + length > der.length) return null;
  const body = der
    .subarray(0, headerSize + length)
    .toString("base64")
    .replace(/.{1,64}/gu, "$&\n");
  return `-----BEGIN CERTIFICATE-----\n${body}-----END CERTIFICATE-----\n`;
}

function certificates(text: string): string[] {
  const blocks = (
    text.match(/-----BEGIN (?:TRUSTED )?CERTIFICATE-----[\s\S]*?-----END (?:TRUSTED )?CERTIFICATE-----/gu) ??
    []
  ).map((b) => (b.startsWith("-----BEGIN TRUSTED") ? fromTrusted(b) : b));
  return blocks.filter((b): b is string => {
    if (b === null) return false;
    try {
      new X509Certificate(b);
      return true;
    } catch (e) {
      warnThrottled("[git-relay] certificate skipped, unreadable", e);
      return false;
    }
  });
}

/** System store (internal PKI), plus the CA given to git on the host (`GIT_SSL_CAINFO`, `GIT_SSL_CAPATH`); throws with the error name if unreadable. */
export function gitAuthorities(): string[] {
  const cainfo = process.env["GIT_SSL_CAINFO"] || "";
  const capath = process.env["GIT_SSL_CAPATH"] || "";
  let ca: string[];
  try {
    ca = [...getCACertificates("system")];
  } catch {
    ca = [...rootCertificates];
  }
  if (cainfo) {
    let text: string;
    try {
      text = readFileSync(cainfo, "latin1");
    } catch (e) {
      throw new Error(osErrorName(e), { cause: e });
    }
    const loaded = certificates(text);
    if (!loaded.length) throw new Error("SSLError");
    ca.push(...loaded);
  }
  if (capath) {
    let names: string[];
    try {
      names = readdirSync(capath).filter((n) => CAPATH_NAME.test(n));
    } catch {
      names = [];
    }
    for (const name of names.sort()) {
      try {
        ca.push(...certificates(readFileSync(path.join(capath, name), "latin1")));
      } catch {
        continue;
      }
    }
  }
  return ca;
}

/** TLS context over these authorities, built once per setting: reading hundreds of certificates blocks the process for tens of milliseconds. */
function tlsContext(): SecureContext {
  const key = JSON.stringify([process.env["GIT_SSL_CAINFO"], process.env["GIT_SSL_CAPATH"]]);
  const known = contexts.get(key) ?? createSecureContext({ ca: gitAuthorities() });
  contexts.set(key, known);
  return known;
}

/** Error name of an upstream failure. */
function upstreamErrorName(e: unknown): string {
  const x = e as { code?: unknown; syscall?: unknown } | null;
  const code = typeof x?.code === "string" ? x.code : "";
  if (code === "UND_ERR_CONNECT_TIMEOUT") return "ConnectTimeout";
  if (code === "UND_ERR_HEADERS_TIMEOUT" || code === "UND_ERR_BODY_TIMEOUT") return "ReadTimeout";
  if (
    x?.syscall === "connect" ||
    x?.syscall === "getaddrinfo" ||
    code.startsWith("ERR_TLS") ||
    /CERT|SSL|SELF_SIGNED|VERIFY/u.test(code)
  )
    return "ConnectError";
  if (code === "UND_ERR_SOCKET" || code === "ECONNRESET") return "ReadError";
  return "RemoteProtocolError";
}

/** git gone mid-response: nothing to report (the ignored OSError case). */
class ClientGone extends Error {}

/** Waits until `res` drains; `ClientGone` when the connection closes before. */
function drained(res: ServerResponse): Promise<void> {
  if (res.destroyed) return Promise.reject(new ClientGone());
  return new Promise((ok, ko) => {
    const onDrain = (): void => {
      res.off("close", onClose);
      ok();
    };
    const onClose = (): void => {
      res.off("drain", onDrain);
      ko(new ClientGone());
    };
    res.once("drain", onDrain);
    res.once("close", onClose);
  });
}

function respond(res: ServerResponse, status: number, message: string): void {
  const body = Buffer.from(message + "\n", "utf-8");
  res.writeHead(status, {
    "Content-Type": "text/plain; charset=utf-8",
    "Content-Length": String(body.length),
    Connection: "close",
  });
  res.end(body);
}

/** One socket of the relay for this process, bound through the open folder (a short path whatever its length). */
class RelayServer {
  readonly name = `${process.pid}.sock`;
  private actives = 0;
  private readonly http: HttpServer;
  private readonly net: Server;
  private readonly socketTickets = new WeakMap<Socket, Ticket>();
  private readonly openSockets = new Set<Socket>();
  private dirFd: number | null = null;

  constructor() {
    this.http = createHttpServer(
      { requestTimeout: 0, headersTimeout: relaySettings.readS * 1000 },
      (req, res) => {
        void this.relayRequest(req, res);
      },
    );
    // One request per connection: the next ones get a 503 without reaching the upstream.
    this.http.maxRequestsPerSocket = 1;
    this.net = createServer((s) => this.accept(s));
    this.net.on("error", (e) => journalDe("git").warn(`[git] relay: connection not accepted (${String(e)})`));
  }

  async listen(dir: string): Promise<void> {
    const fd = openSync(dir, O_PATH | constants.O_DIRECTORY | O_CLOEXEC);
    const shortPath = `/proc/self/fd/${fd}/${this.name}`;
    try {
      try {
        unlinkSync(shortPath);
      } catch (e) {
        if ((e as { code?: unknown }).code !== "ENOENT") throw e;
      }
      await new Promise<void>((ok, ko) => {
        this.net.once("error", ko);
        this.net.listen(shortPath, () => {
          this.net.off("error", ko);
          ok();
        });
      });
      chmodSync(shortPath, 0o666);
      this.dirFd = fd;
    } catch (e) {
      // Closed before the folder: libuv removes the socket by this path, which must not designate another folder.
      if (this.net.listening) await new Promise<void>((ok) => this.net.close(() => ok()));
      closeSync(fd);
      throw e;
    }
  }

  /** Stop (tests): the socket is removed through the folder that is still open. */
  async close(): Promise<void> {
    const closed = new Promise<void>((ok) => this.net.close(() => ok()));
    for (const s of this.openSockets) s.destroy();
    await closed;
    if (this.dirFd !== null) closeSync(this.dirFd);
    this.dirFd = null;
  }

  /** Beyond `maxConnections` open connections the new one is closed without being read; else its ticket is read, in 5 s in all. */
  private accept(s: Socket): void {
    if (this.actives >= relaySettings.maxConnections) {
      s.destroy();
      return;
    }
    this.actives++;
    this.openSockets.add(s);
    let ticket: Ticket | null = null;
    s.once("close", () => {
      this.actives--;
      this.openSockets.delete(s);
      if (ticket !== null) ticket.actives--;
    });
    s.on("error", () => undefined);
    let buffer = Buffer.alloc(0);
    const timer = setTimeout(() => s.destroy(), relaySettings.preambleS * 1000);
    const onData = (b: Buffer): void => {
      buffer = Buffer.concat([buffer, b]);
      const i = buffer.indexOf(0x0a);
      if (i < 0 && buffer.length < 256) return;
      s.off("data", onData);
      s.off("end", onEnd);
      s.pause();
      clearTimeout(timer);
      const length = i >= 0 && i < 256 ? i + 1 : 256;
      ticket = this.readTicket(buffer.subarray(0, length));
      this.serve(s, ticket, buffer.subarray(length));
    };
    const onEnd = (): void => {
      s.off("data", onData);
      clearTimeout(timer);
      s.destroy();
    };
    s.on("data", onData);
    s.once("end", onEnd);
  }

  private readTicket(line: Buffer): Ticket | null {
    const m = PREAMBLE.exec(line.toString("latin1"));
    return m ? enter(m[1] as string) : null;
  }

  /** Refused ticket: closed without a response (the request already sent is read, bounded, for a clean close); else one HTTP request. */
  private serve(s: Socket, ticket: Ticket | null, rest: Buffer): void {
    if (ticket === null) {
      const close = (): void => {
        clearTimeout(m);
        s.end();
        s.destroySoon();
      };
      const m = setTimeout(close, rest.length ? 0 : 200);
      s.once("data", close);
      s.resume();
      return;
    }
    this.socketTickets.set(s, ticket);
    s.setTimeout(relaySettings.readS * 1000, () => s.destroy());
    if (rest.length) s.unshift(rest);
    this.http.emit("connection", s);
    s.resume();
  }

  private async relayRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const t = this.socketTickets.get(req.socket);
    res.shouldKeepAlive = false;
    req.on("error", () => undefined);
    res.on("error", () => undefined);
    if (t === undefined) {
      req.socket.destroy();
      return;
    }
    try {
      const target = req.url ?? "";
      const q = target.indexOf("?");
      const urlPath = q >= 0 ? target.slice(0, q) : target;
      const query = q >= 0 ? target.slice(q + 1) : "";
      if (req.method !== "GET" && req.method !== "POST") {
        respond(res, 501, `Unsupported method (${JSON.stringify(req.method)})`);
        return;
      }
      const allowed =
        req.method === "GET"
          ? query === `service=${t.service}` && isRepoPath(urlPath, t.repo, "/info/refs")
          : !query && q < 0 && isRepoPath(urlPath, t.repo, "/" + t.service);
      if (!allowed) throw new Refusal(403, "Git relay: request outside the authorized operation");
      // The 60 s apply to the reads and writes of git, not to the wait for the upstream (bounded by undici).
      if (req.method === "GET") req.socket.setTimeout(0);
      else req.once("end", () => req.socket.setTimeout(0));
      t.addresses = await allowedAddresses(t);
      const headers: Record<string, string> = {};
      for (let i = 0; i + 1 < req.rawHeaders.length; i += 2) {
        const k = (req.rawHeaders[i] as string).toLowerCase();
        if (REQUEST_HEADERS.has(k)) headers[k] = req.rawHeaders[i + 1] as string;
      }
      let body: AsyncIterable<Uint8Array> | null = null;
      if (req.method === "POST") {
        body = req;
        const length = req.headers["content-length"];
        if (!req.headers["transfer-encoding"]?.toLowerCase().includes("chunked") && length !== undefined)
          headers["content-length"] = String(Number(length));
        if (t.service === RECEIVE) {
          if ((req.headers["content-encoding"] ?? "identity") !== "identity")
            throw new Refusal(415, "Git relay: compressed push not relayed");
          body = await readPushCommands(req, t.refs);
        }
      }
      await this.forward(t, req, res, headers, body);
    } catch (e) {
      if (!(e instanceof Refusal)) {
        req.socket.destroy();
        return;
      }
      t.refusals.push(e.message);
      if (!res.headersSent && !req.socket.destroyed) respond(res, e.status, e.message);
      else req.socket.destroy();
    }
  }

  /** Request to the upstream (no proxy, no redirect); typed credentials added after a first 401 (the discovery is then done again). */
  private async forward(
    t: Ticket,
    req: IncomingMessage,
    res: ServerResponse,
    headers: Record<string, string>,
    body: AsyncIterable<Uint8Array> | null,
  ): Promise<void> {
    let secureContext: SecureContext;
    try {
      secureContext = tlsContext();
    } catch (e) {
      throw new Refusal(
        502,
        "Git relay: unreadable certificate authority (GIT_SSL_CAINFO / GIT_SSL_CAPATH: " +
          `${e instanceof Error ? e.message : String(e)})`,
      );
    }
    // Judged again to connect: the body of a push may have come long after its request was allowed.
    const agent = (t.agent ??= agentEpingle(
      async () => ({ motif: null, adresses: await allowedAddresses(t, t.addresses) }),
      { secureContext, timeout: 30_000 },
      { headersTimeout: 300_000, bodyTimeout: 300_000, allowH2: false },
    ));
    let sent = false;
    try {
      const method = req.method === "POST" ? "POST" : "GET";
      const sentHeaders: Record<string, string> = { ...headers };
      if (t.auth && (!t.authOnChallenge || t.challenged)) sentHeaders["authorization"] = t.auth;
      const send = (
        m: Dispatcher.HttpMethod,
        h: Record<string, string>,
        b: AsyncIterable<Uint8Array> | null,
      ) =>
        agent.request({
          origin: t.upstream,
          path: req.url ?? "/",
          method: m,
          headers: h,
          body: b === null ? null : Readable.from(b),
        });
      let r = await send(method, sentHeaders, body);
      if (r.statusCode === 401 && t.auth && t.authOnChallenge && !t.challenged && method === "GET") {
        t.challenged = true;
        discardBody(r.body);
        sentHeaders["authorization"] = t.auth;
        r = await send("GET", sentHeaders, null);
      }
      try {
        if (r.statusCode >= 300 && r.statusCode < 400) {
          const loc = r.headers["location"];
          const target = Array.isArray(loc) ? (loc[0] ?? "") : (loc ?? "");
          throw new Refusal(
            502,
            `Git relay: the upstream redirects (${r.statusCode}${target ? ` to ${displayUrl(target, t.upstream)}` : ""}); ` +
              "fix the remote URL",
          );
        }
        const outgoing: [string, string][] = [];
        for (const [k, v] of Object.entries(r.headers)) {
          if (!RESPONSE_HEADERS.has(k.toLowerCase()) || v === undefined) continue;
          for (const x of Array.isArray(v) ? v : [v]) outgoing.push([k, x]);
        }
        outgoing.push(["Connection", "close"]);
        req.socket.setTimeout(relaySettings.readS * 1000);
        res.writeHead(r.statusCode, outgoing.flat());
        sent = true;
        for await (const b of r.body) {
          if (!res.write(b)) await drained(res);
        }
        res.end();
      } finally {
        discardBody(r.body);
      }
    } catch (e) {
      if (e instanceof Refusal) throw e;
      if (e instanceof ClientGone || req.socket.destroyed) {
        req.socket.destroy();
        return;
      }
      const reason = `Git relay: upstream unreachable (${upstreamErrorName(e)})`;
      t.refusals.push(reason);
      if (!sent && !res.headersSent) respond(res, 502, reason);
      else req.socket.destroy();
    }
  }
}

const servers = new Map<string, RelayServer>();
const starts = new Map<string, Promise<RelayServer>>();

/** Sockets left by processes of the application that no longer run. */
function removeStaleSockets(dir: string): void {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch (e) {
    warnUnlessMissing("[git-relay] socket folder not listed", e);
    return;
  }
  for (const name of names) {
    if (!name.endsWith(".sock")) continue;
    const stem = name.slice(0, -".sock".length);
    const pid = integerFromText(stem.trim(), { trim: false, unbounded: true });
    if (pid === undefined) continue;
    if (pid === process.pid) continue;
    try {
      process.kill(pid, 0);
    } catch (e) {
      if ((e as { code?: unknown }).code !== "ESRCH") continue;
      bestEffort(
        "[git-relay] stale socket not removed",
        () => unlinkSync(path.join(dir, name)),
        (err) => isErrno(err, "ENOENT"),
      );
    }
  }
}

/** Name of this process's relay socket in `dir` (started when needed). */
export async function relayServer(dir: string): Promise<string> {
  const known = servers.get(dir);
  if (known !== undefined) return known.name;
  let start = starts.get(dir);
  if (start === undefined) {
    start = (async () => {
      mkdirSync(dir, { mode: 0o755, recursive: true });
      chmodSync(dir, 0o755);
      removeStaleSockets(dir);
      const server = new RelayServer();
      await server.listen(dir);
      servers.set(dir, server);
      return server;
    })();
    starts.set(dir, start);
    void start
      .finally(() => starts.delete(dir))
      .then(undefined, (e: unknown) =>
        journalDe("git").debug(
          `[git-relay] start failed (reported to the caller): ${e instanceof Error ? e.name : "error"}`,
        ),
      );
  }
  return (await start).name;
}

/** Tests: stops the relay servers of this process (socket removed). */
export async function stopRelays(): Promise<void> {
  const all = [...servers.values()];
  servers.clear();
  await Promise.all(all.map((s) => s.close()));
}

/** `Basic` of the user name (the token when it is empty) and of the token, as git does. */
export function basicAuth(username: string, token: string): string {
  return "Basic " + Buffer.from(`${username || token}:${token}`, "utf-8").toString("base64");
}

/** `relay` specification given to the agent: socket, ticket, origin (nothing secret). */
export interface RelaySpec {
  readonly socket: string;
  readonly ticket: string;
  readonly origin: string;
}

export interface TicketOptions {
  readonly url: string;
  readonly service: string;
  readonly refs?: Iterable<string>;
  readonly auth?: string;
  /** `auth` is only sent after a 401 of the upstream (typed credentials). */
  readonly authOnChallenge?: boolean;
  readonly guard: TicketGuard;
  readonly durationS?: number;
}

/** Ticket of one operation (specification for the agent, reasons of the refused requests, `challenged`: the upstream asked for the typed credentials, which were sent), revoked at the end of `f`. */
export async function withTicket<T>(
  dir: string,
  o: TicketOptions,
  f: (relay: RelaySpec, refusals: string[], challenged: () => boolean) => Promise<T>,
): Promise<T> {
  if (o.service !== UPLOAD && o.service !== RECEIVE) throw new Error(`unsupported git service: ${o.service}`);
  const [base, repo, origin] = parseRepoUrl(o.url);
  const t: Ticket = {
    upstream: base,
    repo,
    service: o.service,
    refs: new Set(o.refs ?? []),
    auth: o.auth ?? "",
    guard: o.guard,
    addresses: [],
    deadline: now() + (o.durationS ?? 600),
    refusals: [],
    actives: 0,
    authOnChallenge: o.authOnChallenge ?? false,
    challenged: false,
  };
  const name = await relayServer(dir);
  const ticketId = addTicket(t);
  try {
    return await f({ socket: name, ticket: ticketId, origin }, t.refusals, () => t.challenged);
  } finally {
    tickets.delete(ticketId);
    t.deadline = 0;
    void t.agent?.destroy();
  }
}

/** Tests: current requests of a ticket, `null` when it is revoked. */
export function activeRequests(ticketId: string): number | null {
  return tickets.get(ticketId)?.actives ?? null;
}
