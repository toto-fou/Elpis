// SPDX-License-Identifier: MIT
/** packages/browser/src/relay.ts — secret relay of a sandbox's browser (outside the container, in the tool host): HTTP proxy on a unix socket that carries all the outgoing traffic of the browser; destinations judged by the host; for the origins of a secret in use only, TLS terminated by the authority of the instance, substitute of a login replaced by the value (armed window, origin of the secret, request body), 401 Basic and Digest challenges answered by the relay, value and encoded forms purged from the responses; elsewhere an untouched CONNECT tunnel. */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, closeSync, constants, fstatSync, lstatSync, openSync, unlinkSync } from "node:fs";
import path from "node:path";
import { createServer as httpServer, request as httpRequest } from "node:http";
import type {
  ClientRequestArgs,
  IncomingHttpHeaders,
  IncomingMessage,
  Server,
  ServerResponse,
} from "node:http";
import { request as httpsRequest } from "node:https";
import type { RequestOptions as OptionsHttps } from "node:https";
import { connect as netConnect, isIP } from "node:net";
import type { Socket } from "node:net";
import { Transform } from "node:stream";
import type { Duplex, TransformCallback } from "node:stream";
import { pipeline } from "node:stream/promises";
import { connect as tlsConnect, createSecureContext, getCACertificates, TLSSocket } from "node:tls";
import type { ConnectionOptions, SecureContext } from "node:tls";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";

import { isErrno } from "@elpis/common";
import { grabSocket } from "@elpis/security";

import { LeafCertificates } from "./authority";
import { traceStreamAbort, warnNameOnly } from "./trace";
import type { Authority } from "./authority";

/** Verdict of the host on a destination: address to join (never resolved again) and every judged address, or reason of the refusal, the one the model reads (`log`: text of the host's log when it differs). */
export type RelayVerdict =
  | { readonly ok: true; readonly adresse: string; readonly adresses?: readonly string[] }
  | { readonly ok: false; readonly motif: string; readonly journal?: string };
export type RelayJudge = (host: string, port: number) => Promise<RelayVerdict>;

/** Credentials of a secret, resolved by the core at the last moment: SECRET, kept in memory as long as the binding (purge of the responses). */
export interface RelayCredentials {
  readonly username: string;
  readonly secret: string;
}

/** Secret in use in a session of the sandbox's browser. */
export interface RelayBinding {
  readonly id: string;
  readonly nom: string;
  readonly kind: "web-login" | "http-auth";
  /** Origins `scheme://host[:port]` of the secret. */
  readonly origins: readonly string[];
  readonly tls: "strict" | "insecure";
  /** Substitute used once that a login types in place of the password (web-login). */
  readonly placeholder: string | null;
  /** http-auth: key of the service session that asked for the binding; Authorization is only added to the requests that carry it (header `BINDING_HEADER`), never to the other processes of the sandbox. */
  readonly key?: string | null;
  /** Lifetime of the binding without extension (default `bindingMs`). */
  readonly durationMs?: number;
  resoudre(): Promise<RelayCredentials | null>;
}

/** Header that carries the key of an http-auth binding (set by the session of the sandbox service, removed by the relay). */
const BINDING_HEADER = "x-elpis-binding";

interface BindingState {
  readonly l: RelayBinding;
  /** Term of the binding (extended at each call of the account). */
  until: number;
  windowUntil: number;
  valeur: RelayCredentials | null;
  forms: Buffer[];
  substitutions: number;
  refus: number;
  digest: DigestChallenge | null;
  nc: number;
  basic: boolean;
}

interface DigestChallenge {
  readonly realm: string;
  readonly nonce: string;
  readonly opaque: string | null;
  readonly qop: string | null;
  readonly algorithme: string;
}

/** Bounds of the relay; tests tune them. */
export const browserRelaySettings = {
  /** Request body kept in memory to be inspected (substitution, retry after a 401); beyond, to an origin in its login window: 413. */
  maxBody: 1024 * 1024,
  /** Bytes of bodies that one relay keeps in memory at a time (every request); beyond: 503. */
  maxBuffered: 8 * 1024 * 1024,
  /** Upstream connection: total time, every address tried (ms). */
  connectMs: 10_000,
  /** Time before the next address is tried while a connection drags on (ms, RFC 8305). */
  nextAttemptMs: 250,
  /** Default lifetime of a binding without extension (ms). */
  bindingMs: 15 * 60_000,
  /** Substitutions per armed window: one submit (a second one could store the value to read it back otherwise). */
  maxSubstitutions: 1,
};

const HOP_BY_HOP = new Set([
  "proxy-connection",
  "proxy-authorization",
  "connection",
  "keep-alive",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);
const SUBSTITUTION_METHODS = new Set(["POST", "PUT", "PATCH"]);
/** Request headers that never go upstream. */
const NON_RELAYES = new Set([...HOP_BY_HOP, BINDING_HEADER]);
const MASK = "[secret]";

/** Forms under which a value can come back, same list as `secretForms` of the service (services/browser/src/secret_util.ts): raw, URL and form (%xx in upper and lower case, every byte encoded), HTML (named, decimal, hexadecimal entities), JSON (`\/`, `\uXXXX` of the non-ASCII, of the HTML characters or of all), base64, hexadecimal. */
export function valueForms(v: string): string[] {
  if (v.length < 3) return [];
  const o = Buffer.from(v, "utf8");
  const b64 = o.toString("base64");
  const f = new Set([v, b64, b64.replace(/={1,2}$/u, ""), o.toString("base64url"), o.toString("hex")]);
  const percents = [[...o].map((x) => `%${x.toString(16).padStart(2, "0").toUpperCase()}`).join("")];
  try {
    const u = encodeURIComponent(v);
    percents.push(
      u,
      u.replaceAll("%20", "+"),
      new URLSearchParams({ x: v }).toString().slice(2),
      encodeURI(v),
    );
  } catch (e) {
    if (!(e instanceof URIError)) throw e;
  }
  for (const p of percents) {
    f.add(p);
    f.add(p.replace(/%[0-9A-F]{2}/gu, (m) => m.toLowerCase()));
  }
  f.add(
    v
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;"),
  );
  f.add(
    v.replaceAll("&", "&amp;").replaceAll("\u00a0", "&nbsp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;"),
  );
  f.add(v.replaceAll("&", "&amp;").replaceAll("\u00a0", "&nbsp;").replaceAll('"', "&quot;"));
  const car = [...v];
  const html = (c: string): boolean => /[&<>"']/u.test(c);
  const dec = (c: string): string => `&#${c.codePointAt(0) ?? 0};`;
  const hex = (c: string): string => `&#x${(c.codePointAt(0) ?? 0).toString(16)};`;
  f.add(car.map((c) => (html(c) ? dec(c) : c)).join(""));
  f.add(car.map((c) => (html(c) ? hex(c) : c)).join(""));
  f.add(car.map(dec).join(""));
  f.add(car.map(hex).join(""));
  f.add(car.map((c) => hex(c).toUpperCase().replace("&#X", "&#x")).join(""));
  const u4 = (c: string): string => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`;
  const uppercase = (j: string): string =>
    j.replace(/\\u([0-9a-f]{4})/gu, (_m, h: string) => `\\u${h.toUpperCase()}`);
  const json = JSON.stringify(v).slice(1, -1);
  const ascii = json.replace(/[^\p{ASCII}]/gu, (c) => c.split("").map(u4).join(""));
  const safe = (j: string): string => j.replace(/[<>&']/gu, u4);
  for (const j of [json, ascii, safe(json), safe(ascii), v.split("").map(u4).join("")]) {
    f.add(j);
    f.add(j.replaceAll("/", "\\/"));
    f.add(uppercase(j));
  }
  return [...f].filter((x) => x.length >= 3).sort((a, b) => b.length - a.length);
}

/** Forms of an `Authorization: Basic` header (user name and value) that the upstream can send back: raw, base64 (three variants). */
function basicForms(username: string, secret: string): string[] {
  const raw = `${username}:${secret}`;
  const b64 = Buffer.from(raw, "utf8").toString("base64");
  return [raw, b64, b64.replace(/={1,2}$/u, ""), Buffer.from(raw, "utf8").toString("base64url")];
}

/** Value encoded for the body where it replaces the substitute: form, JSON, else raw. */
export function valueForBody(value: string, contentType: string): string {
  const t = contentType.toLowerCase();
  if (t.includes("application/x-www-form-urlencoded"))
    return new URLSearchParams({ x: value }).toString().slice(2);
  if (/[/+]json\b/u.test(t)) return JSON.stringify(value).slice(1, -1);
  return value;
}

/** Replaces every occurrence of `from` by `replacement` in `b`. */
export function replaceBytes(b: Buffer, from: Buffer, replacement: Buffer): Buffer {
  if (from.length === 0) return b;
  const chunks: Buffer[] = [];
  let i = 0;
  for (let j = b.indexOf(from, i); j >= 0; j = b.indexOf(from, i)) {
    chunks.push(b.subarray(i, j), replacement);
    i = j + from.length;
  }
  if (i === 0) return b;
  chunks.push(b.subarray(i));
  return Buffer.concat(chunks);
}

/** Stream that purges forms (bytes) and holds back a tail for the occurrences that straddle two chunks. */
export class Purger extends Transform {
  private rest: Buffer = Buffer.alloc(0);
  private readonly tail: number;
  private readonly forms: readonly Buffer[];
  private readonly replacement: Buffer;

  constructor(forms: readonly Buffer[], replacement: Buffer) {
    super();
    this.forms = forms;
    this.replacement = replacement;
    this.tail = Math.max(0, ...forms.map((f) => f.length - 1));
  }

  override _transform(chunk: Buffer, _e: BufferEncoding, fin: TransformCallback): void {
    let b: Buffer = Buffer.concat([this.rest, chunk]);
    for (const f of this.forms) b = replaceBytes(b, f, this.replacement);
    const cut = Math.max(0, b.length - this.tail);
    this.rest = b.subarray(cut);
    fin(null, b.subarray(0, cut));
  }

  override _flush(fin: TransformCallback): void {
    let b: Buffer = this.rest;
    for (const f of this.forms) b = replaceBytes(b, f, this.replacement);
    fin(null, b);
  }
}

/** WHATWG origin (`scheme://host[:port]`, default port left out) of a host and a port. */
export function originOf(schema: "http" | "https", host: string, port: number): string {
  const h = isIP(host) === 6 ? `[${host}]` : host.toLowerCase();
  const fallback = schema === "https" ? 443 : 80;
  return `${schema}://${h}${port === fallback ? "" : `:${port}`}`;
}

/** Comparable host name: lower case, brackets and final dot removed (`example.com.` is `example.com`). */
function normalHost(h: string): string {
  return h
    .toLowerCase()
    .replace(/^\[|\]$/gu, "")
    .replace(/\.+$/u, "");
}

function hostPort(raw: string, fallback: number): { hote: string; port: number } | null {
  const m = /^\[([^\]]+)\](?::(\d+))?$/u.exec(raw) ?? /^([^:/\s]+)(?::(\d+))?$/u.exec(raw);
  if (!m?.[1]) return null;
  const port = m[2] ? Number(m[2]) : fallback;
  const host = normalHost(m[1]);
  return host && port > 0 && port < 65536 ? { hote: host, port } : null;
}

/** Scheme, host (normalized) and port of an origin `scheme://host[:port]`, `null` when it cannot be read. */
function originParts(o: string): { schema: "http" | "https"; hote: string; port: number } | null {
  try {
    const u = new URL(o);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    const schema = u.protocol === "https:" ? "https" : "http";
    return { schema, hote: normalHost(u.hostname), port: Number(u.port || (schema === "https" ? 443 : 80)) };
  } catch (e) {
    if (!(e instanceof TypeError)) throw e;
    return null;
  }
}

/** Coverage of a destination by the bindings: `exact` by its origin, `bound` also by the same host or the same address on the same port, `schemas` of the origins concerned. */
interface Coverage {
  readonly bound: BindingState[];
  readonly exact: BindingState[];
  readonly schemas: ReadonlySet<"http" | "https">;
}

/** `WWW-Authenticate` challenges of a response (repeated headers kept): scheme and parameters, read in one pass (the header comes from the origin). */
export function authChallenges(raw: readonly string[]): { schema: string; params: Record<string, string> }[] {
  const output: { schema: string; params: Record<string, string> }[] = [];
  for (let i = 0; i + 1 < raw.length; i += 2)
    if ((raw[i] ?? "").toLowerCase() === "www-authenticate") readChallenges(raw[i + 1] ?? "", output);
  return output;
}

/** Token character: ASCII letter, digit, `_` or `-`. */
function isTokenChar(c: number): boolean {
  return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 45;
}

/** Header blank: space, tab, carriage return, line feed. */
function isBlank(c: string | undefined): boolean {
  return c === " " || c === "\t" || c === "\r" || c === "\n";
}

/** Adds the challenges of a value to `output`: a token followed by `=` is a parameter of the current challenge, else a new scheme. */
function readChallenges(t: string, output: { schema: string; params: Record<string, string> }[]): void {
  const n = t.length;
  let i = 0;
  let current: { schema: string; params: Record<string, string> } | null = null;
  const skip = (withComma: boolean): void => {
    while (i < n && (isBlank(t[i]) || (withComma && t[i] === ","))) i++;
  };
  skip(true);
  while (i < n) {
    const start = i;
    while (i < n && isTokenChar(t.charCodeAt(i))) i++;
    const name = t.slice(start, i);
    if (!name) {
      i++;
      skip(true);
      continue;
    }
    skip(false);
    if (current !== null && t[i] === "=") {
      i++;
      skip(false);
      let value: string;
      if (t[i] === '"') {
        const chunks: string[] = [];
        i++;
        while (i < n && t[i] !== '"') {
          if (t[i] === "\\" && i + 1 < n) i++;
          chunks.push(t[i] ?? "");
          i++;
        }
        i++;
        value = chunks.join("");
      } else {
        const d = i;
        while (i < n && t[i] !== "," && !isBlank(t[i])) i++;
        value = t.slice(d, i);
      }
      current.params[name.toLowerCase()] = value;
    } else {
      const c = name.charCodeAt(0);
      if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) {
        current = { schema: name.toLowerCase(), params: {} };
        output.push(current);
      }
    }
    skip(true);
  }
}

/** Digest response (RFC 7616: MD5, SHA-256 and their -sess variants, qop auth or none). */
export function digestResponse(
  d: DigestChallenge,
  id: RelayCredentials,
  method: string,
  uri: string,
  nc: number,
  cnonce: string = randomBytes(8).toString("hex"),
): string {
  const algorithm = d.algorithme.toUpperCase();
  const h = (s: string): string =>
    createHash(algorithm.startsWith("SHA-256") ? "sha256" : "md5")
      .update(s, "utf8")
      .digest("hex");
  let ha1 = h(`${id.username}:${d.realm}:${id.secret}`);
  if (algorithm.endsWith("-SESS")) ha1 = h(`${ha1}:${d.nonce}:${cnonce}`);
  const ha2 = h(`${method}:${uri}`);
  const ncs = nc.toString(16).padStart(8, "0");
  const qop = d.qop ? "auth" : null;
  const response = qop
    ? h(`${ha1}:${d.nonce}:${ncs}:${cnonce}:${qop}:${ha2}`)
    : h(`${ha1}:${d.nonce}:${ha2}`);
  const q = (v: string): string => `"${v.replace(/(["\\])/gu, "\\$1")}"`;
  const fields = [
    `username=${q(id.username)}`,
    `realm=${q(d.realm)}`,
    `nonce=${q(d.nonce)}`,
    `uri=${q(uri)}`,
    `algorithm=${d.algorithme}`,
    `response=${q(response)}`,
  ];
  if (qop) fields.push(`qop=${qop}`, `nc=${ncs}`, `cnonce=${q(cnonce)}`);
  if (d.opaque !== null) fields.push(`opaque=${q(d.opaque)}`);
  return `Digest ${fields.join(", ")}`;
}

function equal(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

/** Body read in memory, held to `max` bytes and reserved as it comes in the relay's budget: the body, or `trop` / `occupe` (reading stopped). */
function readBody(
  req: IncomingMessage,
  max: number,
  tryReserve: (n: number) => boolean,
): Promise<Buffer | "trop" | "occupe"> {
  return new Promise((ok, ko) => {
    const chunks: Buffer[] = [];
    let n = 0;
    const stop = (issue: "trop" | "occupe"): void => {
      req.removeListener("data", data);
      req.pause();
      ok(issue);
    };
    const data = (d: Buffer): void => {
      n += d.length;
      if (n > max) return stop("trop");
      if (!tryReserve(d.length)) return stop("occupe");
      chunks.push(d);
    };
    req.on("data", data);
    req.on("end", () => ok(Buffer.concat(chunks)));
    req.on("error", ko);
    req.on("close", () => {
      if (!req.complete) ko(new Error("request aborted by the client"));
    });
  });
}

/** Request stream relayed without being kept: tells each substitute that goes through (counted as refused), bytes untouched. */
class Detector extends Transform {
  private rest: Buffer = Buffer.alloc(0);
  private readonly searched: readonly { sub: Buffer; seen: () => void }[];
  private readonly tail: number;

  constructor(searched: readonly { sub: Buffer; seen: () => void }[]) {
    super();
    this.searched = searched;
    this.tail = Math.max(0, ...searched.map((c) => c.sub.length - 1));
  }

  override _transform(chunk: Buffer, _e: BufferEncoding, fin: TransformCallback): void {
    const b = Buffer.concat([this.rest, chunk]);
    for (const c of this.searched) if (b.includes(c.sub)) c.seen();
    this.rest = b.subarray(Math.max(0, b.length - this.tail));
    fin(null, chunk);
  }
}

/** Socket open to all (0666: the sandbox service has not the UID of the host) without following a link set by the sandbox: taken with O_PATH|O_NOFOLLOW, checked to be a socket, mode set through /proc/self/fd on that inode only; returns its inode. */
export function openSocketToAll(path: string): number {
  const fd = grabSocket(path);
  try {
    chmodSync(`/proc/self/fd/${fd}`, 0o666);
    return fstatSync(fd).ino;
  } finally {
    closeSync(fd);
  }
}

/** Addresses alternated by family, the family of the first one first (RFC 8305). */
function alternate(addresses: readonly string[]): string[] {
  const first = isIP(addresses[0] ?? "");
  const a = addresses.filter((x) => isIP(x) === first);
  const b = addresses.filter((x) => isIP(x) !== first);
  const output: string[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++)
    output.push(...[a[i], b[i]].filter((x) => x !== undefined));
  return output;
}

/** TCP connection to the first judged address that answers: next try after `nextAttemptMs` or at a failure (Happy Eyeballs), the whole held to `connectMs`. */
export function connectAddresses(addresses: readonly string[], port: number): Promise<Socket> {
  const list = alternate(addresses);
  return new Promise((ok, ko) => {
    const attempts = new Set<Socket>();
    let i = 0;
    let done = false;
    let last: unknown = new Error("no address to connect to");
    let step: NodeJS.Timeout | undefined;
    const total = setTimeout(
      () => finish(new Error(`connection to port ${port} timed out`)),
      browserRelaySettings.connectMs,
    );
    const finish = (e: unknown, s?: Socket): void => {
      if (done) return;
      done = true;
      clearTimeout(total);
      clearTimeout(step);
      for (const x of attempts) if (x !== s) x.destroy();
      if (s) ok(s);
      else ko(e);
    };
    const next = (): void => {
      clearTimeout(step);
      if (done) return;
      const address = list[i++];
      if (address === undefined) {
        if (attempts.size === 0) finish(last);
        return;
      }
      const s = netConnect({ host: address, port });
      attempts.add(s);
      s.once("connect", () => finish(null, s));
      s.on("error", (e) => {
        if (done) return;
        attempts.delete(s);
        s.destroy();
        last = e;
        next();
      });
      step = setTimeout(next, browserRelaySettings.nextAttemptMs);
    };
    next();
  });
}

/** Refusal of the relay; with `req` (body not read) the connection is closed after the response. */
function refuse(res: ServerResponse, status: number, reason: string, req?: IncomingMessage): void {
  if (res.headersSent) return void res.destroy();
  const text = `Blocked by the Elpis browser relay: ${reason}.`;
  res.writeHead(status, {
    "content-type": "text/plain; charset=utf-8",
    "cache-control": "no-store",
    ...(req ? { connection: "close" } : {}),
  });
  res.end(text);
  if (req) res.once("finish", () => req.destroy());
}

interface RelayOptions {
  /** Unix socket of the relay on the host (`<P>/.elpis-agent/browser-relay.sock`). */
  readonly socket: string;
  /** `Proxy-Authorization: Bearer` token expected from the sandbox service. */
  readonly token: string;
  readonly judge: RelayJudge;
  readonly authority: Authority;
  readonly journal?: (m: string) => void;
  /** Trusted authorities for the upstream in strict TLS (default: those of Node and of the system). */
  readonly upstreamCa?: readonly string[];
}

/** Secret relay of the browser of ONE sandbox (one per account). */
export class BrowserRelay {
  private server: Server;
  private readonly internal: Server;
  private readonly leaves: LeafCertificates;
  private readonly bindings = new Map<string, BindingState>();
  private readonly opened = new Set<Socket>();
  private readonly journal: (m: string) => void;
  private ino: number | null = null;
  /** Folder of the socket, kept open as long as the server listens. */
  private dirFd: number | null = null;
  /** Bytes of request bodies kept in memory now (bound `maxBuffered`). */
  private buffered = 0;
  /** Authorities of the joined servers, loaded once. */
  private upstream: SecureContext | undefined;

  private readonly o: RelayOptions;

  constructor(o: RelayOptions) {
    this.o = o;
    this.journal = o.journal ?? ((): void => undefined);
    this.leaves = new LeafCertificates(o.authority);
    this.server = this.createServer();
    this.internal = httpServer((req, res) => {
      const origin = (req.socket as Socket & { elpisOrigin?: string }).elpisOrigin ?? "";
      this.toOrigin(req, res, origin, req.url ?? "/").catch((e: unknown) => this.failure(res, e));
    });
    // CONNECT in a decrypted stream: a tunnel would escape the purge.
    this.internal.on("connect", (_req: IncomingMessage, s: Socket) => {
      s.end("HTTP/1.1 405 Method Not Allowed\r\ncontent-length: 0\r\nconnection: close\r\n\r\n");
    });
    this.internal.on("upgrade", (req: IncomingMessage, s: Socket, head: Buffer) => {
      const origin = (s as Socket & { elpisOrigin?: string }).elpisOrigin ?? null;
      this.upgrade(req, s, head, origin).catch((e: unknown) => this.failure(s, e));
    });
  }

  /** Failure of a request (client gone, upstream cut): connection closed, never an unhandled rejection (the tool host serves every account). */
  private failure(target: ServerResponse | Socket, e: unknown): void {
    this.journal(`request dropped: ${e instanceof Error ? e.message : String(e)}`);
    target.destroy();
  }

  private createServer(): Server {
    const srv = httpServer((req, res) => {
      this.plainRequest(req, res).catch((e: unknown) => this.failure(res, e));
    });
    srv.on("connect", (req: IncomingMessage, s: Socket, head: Buffer) => {
      this.tunnel(req, s, head).catch((e: unknown) => this.failure(s, e));
    });
    srv.on("upgrade", (req: IncomingMessage, s: Socket, head: Buffer) => {
      this.upgrade(req, s, head, null).catch((e: unknown) => this.failure(s, e));
    });
    srv.on("connection", (s: Socket) => this.follow(s));
    return srv;
  }

  /** Listens again (socket removed or replaced in the sandbox), bindings kept. */
  async reopen(): Promise<void> {
    this.server.close();
    this.closeDir();
    this.server = this.createServer();
    await this.open();
  }

  /** Folder of the socket closed after the server: libuv removes the socket by this path, which must still designate the same folder. */
  private closeDir(): void {
    const fd = this.dirFd;
    if (fd === null) return;
    this.dirFd = null;
    closeSync(fd);
  }

  private follow(s: Socket): void {
    this.opened.add(s);
    s.once("close", () => this.opened.delete(s));
    s.on("error", () => s.destroy());
  }

  /** Listens on the socket (0666: the sandbox service has not the UID of the host), former socket removed. */
  async open(): Promise<void> {
    try {
      unlinkSync(this.o.socket);
    } catch (e) {
      if (!isErrno(e, "ENOENT"))
        this.journal(`old relay socket not removed: ${e instanceof Error ? e.name : "error"}`);
    }
    // Socket created through /proc/self/fd/N/name: a sandbox path too long for sun_path (108 bytes) stays usable.
    const folder = openSync(path.dirname(this.o.socket), constants.O_RDONLY | constants.O_DIRECTORY);
    try {
      await new Promise<void>((ok, ko) => {
        this.server.once("error", ko);
        this.server.listen(`/proc/self/fd/${folder}/${path.basename(this.o.socket)}`, () => ok());
      });
    } catch (e) {
      closeSync(folder);
      throw e;
    }
    this.dirFd = folder;
    this.ino = openSocketToAll(this.o.socket);
  }

  /** True when the socket listened to is still the one of the relay (the sandbox can remove or replace the files of /run/elpis). */
  listening(): boolean {
    try {
      const st = lstatSync(this.o.socket);
      return st.isSocket() && st.ino === this.ino && this.server.listening;
    } catch (e) {
      if (!isErrno(e, "ENOENT"))
        warnNameOnly("[browser-relay] socket check failed, relay treated as gone", e);
      return false;
    }
  }

  async close(): Promise<void> {
    for (const s of this.opened) s.destroy();
    await new Promise<void>((ok) => this.server.close(() => ok()));
    this.closeDir();
    this.bindings.clear();
  }

  /** Secret in use in a session: its origins go through the relay (TLS terminated), without an armed window. */
  bind(l: RelayBinding): void {
    this.bindings.set(l.id, {
      l,
      until: Date.now() + (l.durationMs ?? browserRelaySettings.bindingMs),
      windowUntil: 0,
      valeur: null,
      forms: [],
      substitutions: 0,
      refus: 0,
      digest: null,
      nc: 0,
      basic: false,
    });
  }

  /** Opens the substitution window of a web-login binding for `durationMs` (the time of a login). */
  arm(id: string, durationMs: number): void {
    const e = this.bindings.get(id);
    if (e === undefined) return;
    e.windowUntil = Date.now() + durationMs;
    e.substitutions = 0;
    e.refus = 0;
  }

  /** Closes the window; result of the login (substitutions done, substitutes refused). */
  disarm(id: string): { substitutions: number; refus: number } {
    const e = this.bindings.get(id);
    if (e === undefined) return { substitutions: 0, refus: 0 };
    e.windowUntil = 0;
    return { substitutions: e.substitutions, refus: e.refus };
  }

  forget(id: string): void {
    this.bindings.delete(id);
  }

  /** Current bindings (ids, for the tests and the state). */
  ids(): string[] {
    return this.alive().map((e) => e.l.id);
  }

  /** Moves the term of every binding to `durationMs` from now (call of a tool of the account). */
  extend(durationMs: number): void {
    const fin = Date.now() + durationMs;
    for (const e of this.alive()) e.until = Math.max(e.until, fin);
  }

  /** Bindings within their term; the others are forgotten. */
  private alive(): BindingState[] {
    const t = Date.now();
    for (const [id, e] of this.bindings) if (e.until <= t) this.bindings.delete(id);
    return [...this.bindings.values()];
  }

  /** Bindings that cover the judged destination `v` (`schema://host:port`): decided on the normalized name AND on the joined address, so that the origin of a secret is intercepted however it is named (IP address, final dot, other name). */
  private async covering(
    schema: "http" | "https",
    host: string,
    port: number,
    v: { readonly adresse: string; readonly adresses?: readonly string[] },
  ): Promise<Coverage> {
    const bound: BindingState[] = [];
    const exact: BindingState[] = [];
    const schemas = new Set<"http" | "https">();
    if (this.bindings.size === 0) return { bound, exact, schemas };
    const name = normalHost(host);
    const target = new Set(v.adresses ?? [v.adresse]);
    for (const e of this.alive()) {
      let touched = false;
      for (const o of e.l.origins) {
        const p = originParts(o);
        if (p === null || p.port !== port) continue;
        let same = p.hote === name;
        if (!same) {
          const w = await this.o.judge(p.hote, p.port).catch((err: unknown) => {
            warnNameOnly("[browser-relay] origin not judged, not matched", err);
            return null;
          });
          same = w !== null && w.ok && (w.adresses ?? [w.adresse]).some((a) => target.has(a));
        }
        if (!same) continue;
        touched = true;
        schemas.add(p.schema);
        if (p.hote === name && p.schema === schema && !exact.includes(e)) exact.push(e);
      }
      if (touched) bound.push(e);
    }
    return { bound, exact, schemas };
  }

  /** TLS of the upstream for exact bindings: strict, unless all those that cover the origin (at least one) relax it. */
  private optionsTls(
    host: string,
    exact: readonly BindingState[],
  ): Pick<ConnectionOptions, "servername" | "rejectUnauthorized" | "secureContext"> {
    this.upstream ??= createSecureContext({
      ca: this.o.upstreamCa
        ? [...this.o.upstreamCa]
        : [...new Set([...getCACertificates("default"), ...getCACertificates("system")])],
    });
    return {
      ...(isIP(host) ? {} : { servername: host }),
      rejectUnauthorized: !(exact.length > 0 && exact.every((e) => e.l.tls === "insecure")),
      secureContext: this.upstream,
    };
  }

  private allows(req: IncomingMessage): boolean {
    const a = String(req.headers["proxy-authorization"] ?? "");
    const p = a.toLowerCase().startsWith("bearer ") ? a.slice(7).trim() : "";
    return this.o.token !== "" && p !== "" && equal(p, this.o.token);
  }

  private async valeur(e: BindingState): Promise<RelayCredentials | null> {
    if (e.valeur !== null) return e.valeur;
    const v = await e.l.resoudre().catch((err: unknown) => {
      warnNameOnly("[browser-relay] binding not resolved, no secret relayed", err);
      return null;
    });
    if (v === null || !v.secret) return null;
    e.valeur = v;
    const forms = new Set([
      ...valueForms(v.secret),
      ...(e.l.kind === "http-auth" ? basicForms(v.username, v.secret) : []),
    ]);
    e.forms = [...forms].sort((a, b) => b.length - a.length).map((f) => Buffer.from(f, "utf8"));
    return v;
  }

  /** Plain http request (absolute form): refusal, origin of a secret (handled), else relayed as it is. */
  private async plainRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    req.on("error", () => undefined);
    if (!this.allows(req)) return refuse(res, 407, "missing or invalid relay token");
    let u: URL;
    try {
      u = new URL(req.url ?? "");
    } catch (e) {
      if (!(e instanceof TypeError)) throw e;
      return refuse(res, 400, "malformed proxy request");
    }
    if (u.protocol !== "http:") return refuse(res, 400, "only http requests are relayed in clear");
    const host = normalHost(u.hostname);
    if (!host) return refuse(res, 400, "malformed proxy request");
    await this.toOrigin(req, res, originOf("http", host, Number(u.port || 80)), u.pathname + u.search);
  }

  /** CONNECT: refusal, untouched tunnel, or TLS terminated for the origin of a secret. */
  private async tunnel(req: IncomingMessage, client: Socket, head: Buffer): Promise<void> {
    this.follow(client);
    if (!this.allows(req))
      return void client.end("HTTP/1.1 407 Proxy Authentication Required\r\ncontent-length: 0\r\n\r\n");
    const hp = hostPort(req.url ?? "", 443);
    if (hp === null) return void client.end("HTTP/1.1 400 Bad Request\r\ncontent-length: 0\r\n\r\n");
    const v = await this.o.judge(hp.hote, hp.port);
    if (client.destroyed) return;
    if (!v.ok) {
      this.journal(`refused tunnel ${req.url ?? ""}: ${v.journal ?? v.motif}`);
      const body = `Blocked by the Elpis browser relay: ${v.motif}.`;
      return void client.end(
        `HTTP/1.1 403 Forbidden\r\ncontent-type: text/plain; charset=utf-8\r\ncontent-length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
      );
    }
    const c = await this.covering("https", hp.hote, hp.port, v);
    if (client.destroyed) return;
    if (c.bound.length > 0 && !c.schemas.has("https")) {
      // Port of an http origin of a secret: the same interception, in the clear (HTTP or WebSocket in the tunnel).
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) client.unshift(head);
      (client as Socket & { elpisOrigin?: string }).elpisOrigin = originOf("http", hp.hote, hp.port);
      this.internal.emit("connection", client);
      return;
    }
    if (c.bound.length === 0) {
      let upstream: Socket;
      try {
        upstream = await connectAddresses(v.adresses ?? [v.adresse], hp.port);
      } catch (e) {
        this.journal(`tunnel ${req.url ?? ""} unreachable: ${e instanceof Error ? e.message : String(e)}`);
        if (!client.destroyed) client.end("HTTP/1.1 502 Bad Gateway\r\ncontent-length: 0\r\n\r\n");
        return;
      }
      this.follow(upstream);
      const fin = (): void => {
        upstream.destroy();
        client.destroy();
      };
      upstream.on("error", fin);
      client.on("close", fin);
      if (client.destroyed) return fin();
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
      return;
    }
    let context: ReturnType<LeafCertificates["contexte"]>;
    try {
      context = this.leaves.contexte(hp.hote);
    } catch (e) {
      this.journal(`no certificate for ${hp.hote}: ${e instanceof Error ? e.message : String(e)}`);
      return void client.end("HTTP/1.1 502 Bad Gateway\r\ncontent-length: 0\r\n\r\n");
    }
    client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head.length) client.unshift(head);
    const ts = new TLSSocket(client, { isServer: true, secureContext: context }) as TLSSocket & {
      elpisOrigin?: string;
    };
    ts.elpisOrigin = originOf("https", hp.hote, hp.port);
    ts.on("error", () => client.destroy());
    this.internal.emit("connection", ts);
  }

  /** Request to `origin` (plain http, or decrypted https): substitution, HTTP authentication, purge of the response. */
  private async toOrigin(
    req: IncomingMessage,
    res: ServerResponse,
    origin: string,
    path: string,
  ): Promise<void> {
    req.on("error", () => undefined);
    const method = (req.method ?? "GET").toUpperCase();
    // TRACE and TRACK send back the request that the upstream received (substitution, Authorization): never relayed.
    if (method === "TRACE" || method === "TRACK") return refuse(res, 405, `${method} is not relayed`);
    const p = originParts(origin);
    if (p === null) return refuse(res, 400, "malformed destination");
    const https = p.schema === "https";
    const { port, hote: host } = p;
    const v = await this.o.judge(host, port);
    if (!v.ok) {
      this.journal(`refused ${origin}: ${v.journal ?? v.motif}`);
      return refuse(res, 403, v.motif);
    }
    const { bound, exact } = await this.covering(p.schema, host, port, v);
    const now = Date.now();
    const substituts = this.alive().filter((e) => e.l.kind === "web-login" && e.l.placeholder !== null);
    const reasonOf = (e: BindingState, dansUrl: boolean): string | null =>
      !exact.includes(e)
        ? `towards ${origin}, not an origin of the secret`
        : e.windowUntil <= now
          ? "outside the login window"
          : dansUrl
            ? "in the URL (only request bodies are substituted)"
            : !SUBSTITUTION_METHODS.has(method)
              ? `in a ${method} request`
              : e.substitutions >= browserRelaySettings.maxSubstitutions
                ? "too many submissions in this window"
                : null;
    const refusePlaceholder = (e: BindingState, reason: string): void => {
      e.refus++;
      this.journal(`placeholder of secret '${e.l.nom}' not substituted: ${reason}`);
    };
    // Authorization for the session that asked for the binding only: its key is in the request.
    const key = String(req.headers[BINDING_HEADER] ?? "");
    const auth = exact.find(
      (e) => e.l.kind === "http-auth" && typeof e.l.key === "string" && key !== "" && equal(key, e.l.key),
    );
    // Body kept in memory only when it must be inspected: possible substitution (exact origin in its window, allowed method), or retry after a 401 (small known body); else relayed as a stream.
    const max = browserRelaySettings.maxBody;
    const length = req.headers["content-length"] === undefined ? null : Number(req.headers["content-length"]);
    const withoutBody = length === 0 || (length === null && req.headers["transfer-encoding"] === undefined);
    const inWindow = substituts.some(
      (e) => exact.includes(e) && e.windowUntil > now && SUBSTITUTION_METHODS.has(method),
    );
    const keepBody = inWindow || (auth !== undefined && (withoutBody || (length !== null && length <= max)));
    let body: Buffer | null = null;
    if (keepBody) {
      if (length !== null && length > max)
        return refuse(res, 413, `request body over ${max} bytes towards an origin covered by a secret`, req);
      let reserve = 0;
      const release = (): void => {
        this.buffered -= reserve;
        reserve = 0;
      };
      res.once("close", release);
      const lu = await readBody(req, max, (n) => {
        if (this.buffered + n > browserRelaySettings.maxBuffered) return false;
        this.buffered += n;
        reserve += n;
        return true;
      });
      if (lu === "trop") {
        release();
        return refuse(res, 413, `request body over ${max} bytes towards an origin covered by a secret`, req);
      }
      if (lu === "occupe") {
        release();
        return refuse(res, 503, "too many request bodies held by the relay, retry", req);
      }
      body = lu;
    }
    for (const e of substituts) {
      const sub = e.l.placeholder ?? "";
      const dansUrl = path.includes(sub);
      const inBody = body !== null && body.includes(sub);
      if (!dansUrl && !inBody) continue;
      const reason = reasonOf(e, dansUrl);
      const id = reason === null ? await this.valeur(e) : null;
      if (reason !== null || id === null || body === null) {
        refusePlaceholder(e, reason ?? "value unavailable");
        continue;
      }
      body = replaceBytes(
        body,
        Buffer.from(sub, "utf8"),
        Buffer.from(valueForBody(id.secret, String(req.headers["content-type"] ?? "")), "utf8"),
      );
      e.substitutions++;
    }
    const headers: Record<string, string | string[]> = {};
    for (const [k, val] of Object.entries(req.headers as IncomingHttpHeaders))
      if (val !== undefined && !NON_RELAYES.has(k)) headers[k] = val;
    headers["host"] = new URL(origin).host;
    if (bound.length > 0) {
      // Whole response without an unknown coding: a range would only carry a piece of the value, out of reach of the purge.
      headers["accept-encoding"] = "identity";
      delete headers["range"];
      delete headers["if-range"];
    }
    if (body !== null) {
      delete headers["transfer-encoding"];
      headers["content-length"] = String(body.length);
    }
    // Body relayed as a stream: a substitute that goes through is counted as refused (never replaced outside a kept body).
    const flux: NodeJS.ReadableStream =
      body === null && substituts.length > 0 && !withoutBody
        ? req.pipe(
            new Detector(
              substituts
                .filter((e) => !path.includes(e.l.placeholder ?? ""))
                .map((e) => ({
                  sub: Buffer.from(e.l.placeholder ?? "", "utf8"),
                  seen: (): void => refusePlaceholder(e, reasonOf(e, false) ?? "request body not inspected"),
                })),
            ),
          )
        : req;
    const send = (authorization: string | null): Promise<IncomingMessage> =>
      new Promise((ok, ko) => {
        const t = { ...headers, ...(authorization ? { authorization } : {}) };
        // Connection by the judged addresses (next try, bounded time), TLS on top; no agent (no reuse).
        const openConnection = (
          _o: ClientRequestArgs,
          done: (e: Error | null, s: Duplex) => void,
        ): undefined => {
          void connectAddresses(v.adresses ?? [v.adresse], port).then(
            (tcp) => done(null, https ? tlsConnect({ socket: tcp, ...this.optionsTls(host, exact) }) : tcp),
            (e: unknown) => (done as (e: Error) => void)(e instanceof Error ? e : new Error(String(e))),
          );
          return undefined;
        };
        const options = {
          port,
          method,
          path,
          headers: t,
          setHost: false,
          createConnection: openConnection,
        };
        const r = https ? httpsRequest(options as OptionsHttps, ok) : httpRequest(options, ok);
        r.on("error", ko);
        res.once("close", () => r.destroy());
        if (body !== null) r.end(body);
        else flux.pipe(r);
      });
    let r: IncomingMessage;
    try {
      r = await send(auth ? await this.knownAuthorization(auth, method, path) : null);
      if (r.statusCode === 401 && auth !== undefined && body !== null) {
        const a = await this.answerChallenge(auth, r.rawHeaders, method, path);
        if (a !== null) {
          r.resume();
          r = await send(a);
        }
      }
    } catch (e) {
      this.journal(`upstream ${origin} unreachable: ${e instanceof Error ? e.message : String(e)}`);
      return refuse(res, 502, "upstream unreachable");
    }
    const forms = [...new Set(bound.flatMap((e) => e.forms))].sort((a, b) => b.length - a.length);
    const replacement = Buffer.from(
      bound.find((e) => e.l.placeholder !== null && e.forms.length)?.l.placeholder ?? MASK,
      "utf8",
    );
    const output: Record<string, string | string[]> = {};
    const purger = (t: string): string => {
      let x = t;
      for (const f of forms) x = x.split(f.toString("utf8")).join(replacement.toString("utf8"));
      return x;
    };
    const raw = r.rawHeaders;
    for (let i = 0; i + 1 < raw.length; i += 2) {
      const k = (raw[i] ?? "").toLowerCase();
      if (HOP_BY_HOP.has(k)) continue;
      if (bound.length > 0 && (k === "content-length" || k === "content-encoding")) continue;
      const val = purger(raw[i + 1] ?? "");
      const already = output[k];
      output[k] = already === undefined ? val : ([] as string[]).concat(already, val);
    }
    if (bound.length === 0) {
      res.writeHead(r.statusCode ?? 502, r.statusMessage, output);
      await pipeline(r, res).catch((e: unknown) => {
        traceStreamAbort("[browser-relay] response stream aborted", e);
        res.destroy();
      });
      return;
    }
    // One known coding is decoded then purged; any other (zstd, stacked codings "gzip, br") would go through without a purge: refused.
    const encoding = String(r.headers["content-encoding"] ?? "")
      .toLowerCase()
      .trim();
    const steps: NodeJS.ReadWriteStream[] = [];
    if (encoding === "gzip" || encoding === "x-gzip") steps.push(createGunzip());
    else if (encoding === "deflate") steps.push(createInflate());
    else if (encoding === "br") steps.push(createBrotliDecompress());
    else if (encoding !== "" && encoding !== "identity") {
      r.resume();
      this.journal(`response of ${origin} refused: content encoding '${encoding}' cannot be scrubbed`);
      return refuse(res, 502, `content encoding '${encoding}' of an origin covered by a secret`);
    }
    res.writeHead(r.statusCode ?? 502, r.statusMessage, output);
    if (forms.length) steps.push(new Purger(forms, replacement));
    await (pipeline as (...f: unknown[]) => Promise<void>)(r, ...steps, res).catch((e: unknown) => {
      traceStreamAbort("[browser-relay] scrubbed response stream aborted", e);
      res.destroy();
    });
  }

  /** Authorization known in advance for an http-auth binding (Basic after a first challenge, Digest with the current nonce). */
  private async knownAuthorization(e: BindingState, method: string, uri: string): Promise<string | null> {
    if (!e.basic && e.digest === null) return null;
    const id = await this.valeur(e);
    if (id === null) return null;
    if (e.digest !== null) return digestResponse(e.digest, id, method, uri, ++e.nc);
    return "Basic " + Buffer.from(`${id.username}:${id.secret}`, "utf8").toString("base64");
  }

  /** Answer to a 401 challenge of the upstream (Basic or Digest), kept for the next requests; `null` without a usable challenge. */
  private async answerChallenge(
    e: BindingState,
    raw: readonly string[],
    method: string,
    uri: string,
  ): Promise<string | null> {
    const challenges = authChallenges(raw);
    const digest = challenges.find(
      (d) => d.schema === "digest" && /^(md5|sha-256)(-sess)?$/iu.test(d.params["algorithm"] ?? "MD5"),
    );
    const basic = challenges.find((d) => d.schema === "basic");
    if (digest === undefined && basic === undefined) return null;
    const id = await this.valeur(e);
    if (id === null) return null;
    if (digest !== undefined) {
      const qop = (digest.params["qop"] ?? "").split(",").map((x) => x.trim().toLowerCase());
      e.digest = {
        realm: digest.params["realm"] ?? "",
        nonce: digest.params["nonce"] ?? "",
        opaque: digest.params["opaque"] ?? null,
        qop: qop.includes("auth") ? "auth" : null,
        algorithme: digest.params["algorithm"] ?? "MD5",
      };
      e.nc = 0;
      return digestResponse(e.digest, id, method, uri, ++e.nc);
    }
    e.basic = true;
    return "Basic " + Buffer.from(`${id.username}:${id.secret}`, "utf8").toString("base64");
  }

  /** WebSocket (upgrade): relayed as it is, without substitution nor purge (out of the scope of the secrets). */
  private async upgrade(
    req: IncomingMessage,
    client: Socket,
    head: Buffer,
    interceptedOrigin: string | null,
  ): Promise<void> {
    this.follow(client);
    let u: URL;
    try {
      u = new URL(interceptedOrigin === null ? (req.url ?? "") : `${interceptedOrigin}${req.url ?? "/"}`);
    } catch (e) {
      if (!(e instanceof TypeError)) throw e;
      return void client.destroy();
    }
    if (interceptedOrigin === null && !this.allows(req)) return void client.destroy();
    const tls = u.protocol === "https:" || u.protocol === "wss:";
    const port = Number(u.port || (tls ? 443 : 80));
    const host = normalHost(u.hostname);
    const v = await this.o.judge(host, port);
    if (!v.ok) {
      this.journal(`refused websocket ${u.origin}: ${v.journal ?? v.motif}`);
      return void client.destroy();
    }
    if (client.destroyed) return void client.destroy();
    // Upstream in TLS as for a request: strict, unless every exact binding relaxes it.
    const { exact } = await this.covering(tls ? "https" : "http", host, port, v);
    if (client.destroyed) return;
    const lines = [`${req.method ?? "GET"} ${u.pathname}${u.search} HTTP/1.1`];
    for (let i = 0; i + 1 < req.rawHeaders.length; i += 2)
      if (
        !/^proxy-/iu.test(req.rawHeaders[i] ?? "") &&
        (req.rawHeaders[i] ?? "").toLowerCase() !== BINDING_HEADER
      )
        lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
    let tcp: Socket;
    try {
      tcp = await connectAddresses(v.adresses ?? [v.adresse], port);
    } catch (e) {
      warnNameOnly("[browser-relay] upstream connection failed, client closed", e);
      return void client.destroy();
    }
    if (client.destroyed) return void tcp.destroy();
    const upstream = tls ? tlsConnect({ socket: tcp, ...this.optionsTls(host, exact) }) : tcp;
    this.follow(upstream);
    const ready = (): void => {
      upstream.write(lines.join("\r\n") + "\r\n\r\n");
      if (head.length) upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    };
    if (tls) upstream.once("secureConnect", ready);
    else ready();
    upstream.on("error", () => client.destroy());
    client.on("close", () => upstream.destroy());
  }
}
