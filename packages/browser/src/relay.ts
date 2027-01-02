// SPDX-License-Identifier: MIT
/** packages/browser/src/relay.ts — secret relay of a sandbox's browser (outside the container, in the tool host): HTTP proxy on a unix socket that carries all the outgoing traffic of the browser; destinations judged by the host; for the origins of a secret in use only, TLS terminated by the authority of the instance, substitute of a login replaced by the value (armed window, origin of the secret, request body), 401 Basic and Digest challenges answered by the relay, value and encoded forms purged from the responses; elsewhere an untouched CONNECT tunnel. */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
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
import { isIP } from "node:net";
import type { Socket } from "node:net";
import { Transform } from "node:stream";
import type { Duplex, TransformCallback } from "node:stream";
import { pipeline } from "node:stream/promises";
import { connect as tlsConnect, createSecureContext, getCACertificates, TLSSocket } from "node:tls";
import type { ConnectionOptions, SecureContext } from "node:tls";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";

import { normalHost, webAddress } from "@elpis/common";
import type { EgressOutcome, EgressVerdict } from "@elpis/sandbox/shared";
import { carry, connectAddresses, sandboxRelay, secretForms } from "@elpis/security";
import type { SandboxRelay } from "@elpis/security";

import { LeafCertificates } from "./authority";
import { traceStreamAbort, warnNameOnly } from "./trace";
import type { Authority } from "./authority";

/** Judge of the destinations, on the host: addresses to join (never resolved again), or reason of the refusal, the one the model reads. */
export type RelayJudge = (host: string, port: number) => Promise<EgressVerdict>;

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
  /** Lifetime of the binding without extension. */
  readonly durationMs: number;
  resoudre(): Promise<RelayCredentials | null>;
}

/** Header that carries the key of an http-auth binding (set by the session of the sandbox service, removed by the relay). */
const BINDING_HEADER = "x-elpis-binding";
/** Header of the sandbox service, `1` while no code of the agent runs in its pages: what they ask for is the doing of the sites. A page cannot write a header of this family. */
const SITES_ONLY_HEADER = "proxy-elpis-sites-only";
const sitesOnly = (req: IncomingMessage): boolean => req.headers[SITES_ONLY_HEADER] === "1";

/** Connection decrypted by the relay: its site, and whether its tunnel was opened for the content of a site. */
type Tunnel = Socket & { elpisOrigin?: string; elpisContent?: boolean };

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
const NON_RELAYES = new Set([...HOP_BY_HOP, BINDING_HEADER, SITES_ONLY_HEADER]);
const MASK = "[secret]";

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

function hostPort(raw: string, fallback: number): { hote: string; port: number } | null {
  const m = /^\[([^\]]+)\](?::(\d+))?$/u.exec(raw) ?? /^([^:/\s]+)(?::(\d+))?$/u.exec(raw);
  if (!m?.[1]) return null;
  const port = m[2] ? Number(m[2]) : fallback;
  const host = normalHost(m[1]);
  return host && port > 0 && port < 65536 ? { hote: host, port } : null;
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

/** Refusal of the relay, which a page of another site cannot take for an answer of the destination; with `req` (body not read) the connection is closed after the response. */
function refuse(res: ServerResponse, status: number, reason: string, req?: IncomingMessage): void {
  if (res.headersSent) return void res.destroy();
  const text = `Blocked by the Elpis browser relay: ${reason}.`;
  res.writeHead(status, {
    "content-type": "text/plain; charset=utf-8",
    "cache-control": "no-store",
    "cross-origin-resource-policy": "same-origin",
    ...(req ? { connection: "close" } : {}),
  });
  res.end(text);
  if (req) res.once("finish", () => req.destroy());
}

interface RelayOptions {
  /** Unix socket of the relay on the host (`<SANDBOX_DIR>/.elpis-net/<account id>/browser-relay.sock`). */
  readonly socket: string;
  /** `Proxy-Authorization: Bearer` token expected from the sandbox service. */
  readonly token: string;
  readonly judge: RelayJudge;
  /** Whether the user lets the browser join a destination `judge` allows; `content`: a site asks for it, no code of the agent runs in the pages. */
  readonly approve?: (host: string, port: number, local: boolean, content: boolean) => Promise<boolean>;
  /** Told each destination the browser asks for, with its verdict. */
  readonly report?: (host: string, port: number, v: EgressOutcome) => void;
  readonly authority: Authority;
  readonly journal?: (m: string) => void;
  /** Trusted authorities for the upstream in strict TLS (default: those of Node and of the system). */
  readonly upstreamCa?: readonly string[];
}

/** Secret relay of the browser of ONE sandbox (one per account). */
export class BrowserRelay {
  private readonly internal: Server;
  private readonly leaves: LeafCertificates;
  private readonly bindings = new Map<string, BindingState>();
  private readonly journal: (m: string) => void;
  private readonly socket: SandboxRelay;
  /** Bytes of request bodies kept in memory now (bound `maxBuffered`). */
  private buffered = 0;
  /** Authorities of the joined servers, loaded once. */
  private upstream: SecureContext | undefined;

  private readonly o: RelayOptions;

  constructor(o: RelayOptions) {
    this.o = o;
    this.journal = o.journal ?? ((): void => undefined);
    this.leaves = new LeafCertificates(o.authority);
    this.internal = httpServer((req, res) => {
      const { elpisOrigin = "", elpisContent } = req.socket as Tunnel;
      this.toOrigin(req, res, elpisOrigin, req.url ?? "/", elpisContent).catch((e: unknown) =>
        this.failure(res, e),
      );
    });
    // CONNECT in a decrypted stream: a tunnel would escape the purge.
    this.internal.on("connect", (_req: IncomingMessage, s: Socket) => {
      s.end("HTTP/1.1 405 Method Not Allowed\r\ncontent-length: 0\r\nconnection: close\r\n\r\n");
    });
    this.internal.on("upgrade", (req: IncomingMessage, s: Socket, head: Buffer) => {
      const { elpisOrigin = null, elpisContent } = s as Tunnel;
      this.upgrade(req, s, head, elpisOrigin, elpisContent).catch((e: unknown) => this.failure(s, e));
    });
    this.socket = sandboxRelay(this.createServer(), o.socket);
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
      this.upgrade(req, s, head, null, sitesOnly(req)).catch((e: unknown) => this.failure(s, e));
    });
    return srv;
  }

  /** Listens on the socket, former one removed, bindings kept. */
  open(): Promise<void> {
    return this.socket.open();
  }

  /** True when the socket listened to is still the one of the relay. */
  listening(): boolean {
    return this.socket.listening();
  }

  /** Every connection cut, bindings kept: the browser opens them again. */
  cut(): void {
    this.socket.cut();
  }

  close(): void {
    this.socket.close();
    this.bindings.clear();
  }

  /** Secret in use in a session: its origins go through the relay (TLS terminated), without an armed window. */
  bind(l: RelayBinding): void {
    this.bindings.set(l.id, {
      l,
      until: Date.now() + l.durationMs,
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
    v: { readonly addresses: readonly string[] },
  ): Promise<Coverage> {
    const bound: BindingState[] = [];
    const exact: BindingState[] = [];
    const schemas = new Set<"http" | "https">();
    if (this.bindings.size === 0) return { bound, exact, schemas };
    const name = normalHost(host);
    const target = new Set(v.addresses);
    for (const e of this.alive()) {
      let touched = false;
      for (const o of e.l.origins) {
        const p = webAddress(o);
        if (p === null || p.port !== port) continue;
        let same = p.host === name;
        if (!same) {
          const w = await this.o.judge(p.host, p.port).catch((err: unknown) => {
            warnNameOnly("[browser-relay] origin not judged, not matched", err);
            return null;
          });
          // Not judged, the origin may be this address: its replies are scrubbed.
          same = !w?.ok || w.addresses.some((a) => target.has(a));
        }
        if (!same) continue;
        touched = true;
        schemas.add(p.scheme);
        if (p.host === name && p.scheme === schema && !exact.includes(e)) exact.push(e);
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
      ...secretForms(v.secret),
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
    const origin = originOf("http", host, Number(u.port || 80));
    await this.toOrigin(req, res, origin, u.pathname + u.search, sitesOnly(req));
  }

  /** Verdict on a destination the browser asks for, then the say of the user. */
  private async asked(host: string, port: number, content: boolean): Promise<EgressOutcome> {
    const { judge, approve, report } = this.o;
    const allowed = await judge(host, port);
    const v: EgressOutcome =
      !allowed.ok || !approve || (await approve(host, port, allowed.local !== false, content))
        ? allowed
        : { ok: false, rule: "approval", reason: "not approved by the user" };
    report?.(host, port, v);
    return v;
  }

  /** CONNECT: refusal, untouched tunnel, or TLS terminated for the origin of a secret. */
  private async tunnel(req: IncomingMessage, client: Socket, head: Buffer): Promise<void> {
    if (!this.allows(req))
      return void client.end("HTTP/1.1 407 Proxy Authentication Required\r\ncontent-length: 0\r\n\r\n");
    const hp = hostPort(req.url ?? "", 443);
    if (hp === null) return void client.end("HTTP/1.1 400 Bad Request\r\ncontent-length: 0\r\n\r\n");
    const v = await this.asked(hp.hote, hp.port, sitesOnly(req));
    if (client.destroyed) return;
    if (!v.ok) {
      this.journal(`refused tunnel ${req.url ?? ""}: ${v.reason}`);
      const body = `Blocked by the Elpis browser relay: ${v.reason}.`;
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
      Object.assign(client, {
        elpisOrigin: originOf("http", hp.hote, hp.port),
        elpisContent: sitesOnly(req),
      } satisfies Partial<Tunnel>);
      this.internal.emit("connection", client);
      return;
    }
    if (c.bound.length === 0) {
      let upstream: Socket;
      try {
        upstream = await connectAddresses(v.addresses, hp.port, { allowHalfOpen: true });
      } catch (e) {
        this.journal(`tunnel ${req.url ?? ""} unreachable: ${e instanceof Error ? e.message : String(e)}`);
        if (!client.destroyed) client.end("HTTP/1.1 502 Bad Gateway\r\ncontent-length: 0\r\n\r\n");
        return;
      }
      if (client.destroyed) return void upstream.destroy();
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) client.unshift(head);
      return carry(client, upstream, req.url ?? "");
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
    const ts: TLSSocket & Tunnel = new TLSSocket(client, { isServer: true, secureContext: context });
    ts.elpisOrigin = originOf("https", hp.hote, hp.port);
    ts.elpisContent = sitesOnly(req);
    ts.on("error", () => client.destroy());
    this.internal.emit("connection", ts);
  }

  /** Request to `origin` (plain http, or decrypted https): substitution, HTTP authentication, purge of the response. */
  private async toOrigin(
    req: IncomingMessage,
    res: ServerResponse,
    origin: string,
    path: string,
    content = false,
  ): Promise<void> {
    req.on("error", () => undefined);
    // A browser waits for a reply before its next request: the others on the same connection would escape its bounds.
    if (res.socket === null) return void req.socket.destroy();
    const method = (req.method ?? "GET").toUpperCase();
    // TRACE and TRACK send back the request that the upstream received (substitution, Authorization): never relayed.
    if (method === "TRACE" || method === "TRACK") return refuse(res, 405, `${method} is not relayed`);
    const p = webAddress(origin);
    if (p === null) return refuse(res, 400, "malformed destination");
    const https = p.scheme === "https";
    const { port, host } = p;
    const v = await this.asked(host, port, content);
    if (!v.ok) {
      this.journal(`refused ${origin}: ${v.reason}`);
      return refuse(res, 403, v.reason);
    }
    const { bound, exact } = await this.covering(p.scheme, host, port, v);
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
        if (res.destroyed) return ko(new Error("client gone"));
        const t = { ...headers, ...(authorization ? { authorization } : {}) };
        // Connection by the judged addresses (next try, bounded time), TLS on top; no agent (no reuse).
        const openConnection = (
          _o: ClientRequestArgs,
          done: (e: Error | null, s: Duplex) => void,
        ): undefined => {
          void connectAddresses(v.addresses, port).then(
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
    content = false,
  ): Promise<void> {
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
    const v = await this.asked(host, port, content);
    if (!v.ok) {
      this.journal(`refused websocket ${u.origin}: ${v.reason}`);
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
      tcp = await connectAddresses(v.addresses, port, { allowHalfOpen: true });
    } catch (e) {
      warnNameOnly("[browser-relay] upstream connection failed, client closed", e);
      return void client.destroy();
    }
    if (client.destroyed) return void tcp.destroy();
    const upstream = tls ? tlsConnect({ socket: tcp, ...this.optionsTls(host, exact) }) : tcp;
    const ready = (): void => {
      upstream.write(lines.join("\r\n") + "\r\n\r\n");
      if (head.length) upstream.write(head);
      carry(client, upstream, u.host);
    };
    if (tls) upstream.once("secureConnect", ready);
    else ready();
    upstream.on("error", () => client.destroy());
    client.on("close", () => upstream.destroy());
  }
}
