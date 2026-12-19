// SPDX-License-Identifier: MIT
/** apps/core/src/git/http.ts — JSON client of the git APIs: JSON GET or POST, redirects of a GET followed, SSRF guard on every hop over pinned addresses, connections kept for the calls that follow, credentials never sent to another host; never throws. */
import type { LookupFunction } from "node:net";
import { createSecureContext } from "node:tls";

import { Agent, request } from "undici";
import type { Dispatcher } from "undici";

import { hostname, port, urlsplit, safeSlice } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { autoritesTls } from "@elpis/http";
import { cibleNonAmbigue } from "@elpis/security";
import type { Resolveur } from "@elpis/security";

import { gitGuard } from "./guard";

const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 10;
// Headers carrying a credential: dropped when a redirect changes host or goes from https to http.
const SECRET_HEADERS: ReadonlySet<string> = new Set(["authorization", "private-token"]);
const DECODER = new TextDecoder("utf-8", { ignoreBOM: true });
export const BODY_LIMIT = 8 * 1024 * 1024;

const TIMEOUT_MS = 12_000;
const PINNED_MAX = 256;
/** Addresses the guard last validated for a host, the only ones its connections go to. */
const pinned = new Map<string, readonly string[]>();

function pin(host: string, addresses: readonly string[]): void {
  pinned.delete(host);
  pinned.set(host, addresses);
  if (pinned.size > PINNED_MAX) pinned.delete(pinned.keys().next().value as string);
}

/** Target read by undici (WHATWG): refused if it does not name the same host and port as `urlsplit` (guard against a parsing discrepancy). */
function whatwgTarget(url: string): URL | string {
  const p = urlsplit(url);
  if (p.scheme !== "http" && p.scheme !== "https") return `Network: unknown url type: ${p.scheme}`;
  return cibleNonAmbigue(url) ?? "Network: URL refused (ambiguous host)";
}

/** A redirect that changes host, effective port (except an http:80 → https:443 upgrade) or goes from https to http no longer carries credentials. */
export function shouldDropCredentials(current: string, next: string): boolean {
  const a = urlsplit(current);
  const b = urlsplit(next);
  const pa = port(a) || (a.scheme === "https" ? 443 : 80);
  const pb = port(b) || (b.scheme === "https" ? 443 : 80);
  const upgrade = a.scheme === "http" && b.scheme === "https" && pa === 80 && pb === 443;
  return (
    hostname(a) !== hostname(b) || (pa !== pb && !upgrade) || (a.scheme === "https" && b.scheme === "http")
  );
}

/** Body read as a stream, `null` beyond `BODY_LIMIT` (read interrupted). */
async function readBody(body: Dispatcher.ResponseData["body"]): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const m of body as AsyncIterable<Buffer>) {
    total += m.length;
    if (total > BODY_LIMIT) {
      body.destroy();
      return null;
    }
    chunks.push(m);
  }
  return Buffer.concat(chunks);
}

/** `lookup` of a connection: only the addresses the guard validated for this name, without a new resolution. */
const pinnedLookup: LookupFunction = (host, options, callback) => {
  const addresses = (pinned.get(host.toLowerCase()) ?? []).map((a) => ({
    address: a,
    family: a.includes(":") ? 6 : 4,
  }));
  const first = addresses[0];
  if (first === undefined)
    callback(Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: "ENOTFOUND" }), "", 0);
  else if (options.all) callback(null, addresses);
  else callback(null, first.address, first.family);
};

let agent: Agent | null = null;

/** Connections of the outgoing calls, over the CAs of `autoritesTls()` (internal PKI); an idle one is kept a few seconds, for the next page or the next call. */
function connections(): Agent {
  agent ??= new Agent({
    connect: {
      timeout: TIMEOUT_MS,
      secureContext: createSecureContext({ ca: [...autoritesTls()] }),
      lookup: pinnedLookup,
    },
    keepAliveMaxTimeout: 10_000,
    allowH2: false,
  });
  return agent;
}

function decode(bytes: Buffer): string {
  return DECODER.decode(bytes);
}

/** A 2xx reply: its JSON (`{}` when empty), `more` when a `Link` header announces another page; a failure when it is not JSON, as a sign-in page is. */
function accepted(status: number, bytes: Buffer, link: string): Dict {
  const raw = decode(bytes);
  try {
    const body: unknown = raw ? JSON.parse(raw) : {};
    return { ok: true, status, body, ...(/;\s*rel="?next\b/iu.test(link) ? { more: true } : {}) };
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    const error = `HTTP ${status}: the reply is not JSON (a sign-in page, or a wrong API address)`;
    return { ok: false, status, body: safeSlice(raw, 0, 500), error };
  }
}

function httpError(code: number, reason: string, bytes: Buffer): Dict {
  return {
    ok: false,
    status: code,
    body: safeSlice(decode(bytes), 0, 500),
    error: `HTTP ${code}: ${reason}`,
  };
}

export const NOT_TLS = "the server does not answer in https";
export const NOT_TRUSTED = "certificate verify failed";
export const TLS_REFUSED = "secure connection failed";

const NETWORK_ERRORS: Readonly<Record<string, string>> = {
  ENOTFOUND: "name or service not known",
  EAI_AGAIN: "temporary failure in name resolution",
  ECONNREFUSED: "connection refused",
  EHOSTUNREACH: "no route to host",
  ENETUNREACH: "network is unreachable",
  UND_ERR_CONNECT_TIMEOUT: "timed out",
  ERR_SSL_WRONG_VERSION_NUMBER: NOT_TLS,
  ERR_SSL_PACKET_LENGTH_TOO_LONG: NOT_TLS,
};

function errorCode(e: unknown): string {
  const c = (e as { code?: unknown } | null)?.code;
  return typeof c === "string" ? c : "";
}

/** undici error → client message (`Network: …` for a URL error, `Type: message` otherwise). */
function networkError(e: unknown): Dict {
  const c = errorCode(e) || errorCode((e as { cause?: unknown } | null)?.cause);
  const network = Object.hasOwn(NETWORK_ERRORS, c) ? NETWORK_ERRORS[c] : undefined;
  if (network !== undefined) return { ok: false, status: 0, error: `Network: ${network}` };
  if (/^(?:EPROTO$|UNABLE_TO_|HOSTNAME_)|CERT|SSL|TLS/u.test(c)) {
    // An expired certificate or another name is the server's fault; an unknown authority is added here.
    const what = /^UNABLE_TO_|SELF_SIGNED/u.test(c) ? NOT_TRUSTED : TLS_REFUSED;
    const { reason, message } = e as { reason?: string; message: string };
    return { ok: false, status: 0, error: `Network: ${what}: ${reason ?? message}` };
  }
  if (c === "UND_ERR_HEADERS_TIMEOUT" || c === "UND_ERR_BODY_TIMEOUT")
    return { ok: false, status: 0, error: "Timeout: timed out" };
  if (c === "ECONNRESET")
    return { ok: false, status: 0, error: "Connection reset: the server reset the connection" };
  if (c === "UND_ERR_SOCKET")
    return {
      ok: false,
      status: 0,
      error: "Connection closed by the server: no response received",
    };
  const name = e instanceof RangeError ? "Invalid URL" : e instanceof Error ? e.name : "Error";
  return { ok: false, status: 0, error: `${name}: ${e instanceof Error ? e.message : String(e)}` };
}

function firstValue(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

export interface HttpOptions {
  readonly method?: "GET" | "POST";
  /** JSON body, `Content-Type: application/json` by default. */
  readonly body?: Dict;
  readonly headers?: Readonly<Record<string, string>>;
  readonly ssrfAllowHosts?: Iterable<string>;
  readonly ssrfAllowSchemes?: Iterable<string>;
  /** First hop judged as `criticalOnly` (an already validated connector `api_base`, LAN allowed); redirects stay strict. */
  readonly ssrfCriticalOnly?: boolean;
  /** DNS resolution (default: system), once per request, addresses pinned for the connection. */
  readonly resoudre?: Resolveur;
}

const TOO_LARGE: Dict = { ok: false, status: 0, error: "Network: response of more than 8 MiB refused" };

/** `{ok, status, body}` or `{ok: false, status, body?, error}`; SSRF guard before every request, redirects included; a redirected POST is an HTTP error that names the new address, nothing is sent again. */
export async function httpJson(url: string, options: HttpOptions = {}): Promise<Dict> {
  const guard = {
    allowSchemes: [...(options.ssrfAllowSchemes ?? ["https"])],
    allowHosts: [...(options.ssrfAllowHosts ?? [])],
    ...(options.resoudre ? { resoudre: options.resoudre } : {}),
  };
  let headers: Record<string, string> = {
    Accept: "application/json",
    "User-Agent": "elpis-git/1",
    ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
    ...options.headers,
  };
  let current = url;
  try {
    let verdict = await gitGuard(current, { ...guard, criticalOnly: options.ssrfCriticalOnly === true });
    if (verdict.motif) return { ok: false, status: 0, error: `blocked: ${verdict.motif}` };
    for (let hops = 0; ; hops++) {
      const target = whatwgTarget(current);
      if (typeof target === "string") return { ok: false, status: 0, error: target };
      if (verdict.adresses !== null) pin(target.hostname.toLowerCase(), verdict.adresses);
      const r = await request(target, {
        method: options.method ?? "GET",
        headers,
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
        dispatcher: connections(),
        headersTimeout: TIMEOUT_MS,
        bodyTimeout: TIMEOUT_MS,
      });
      const bytes = await readBody(r.body);
      if (bytes === null) return TOO_LARGE;
      const reason = (r.statusText || "").trim();
      if (r.statusCode >= 200 && r.statusCode < 300)
        return accepted(r.statusCode, bytes, String(r.headers["link"] ?? ""));
      const location = REDIRECT_STATUSES.has(r.statusCode) ? firstValue(r.headers["location"]) : undefined;
      if (location === undefined) return httpError(r.statusCode, reason, bytes);
      // A header is read byte by byte: its text is in UTF-8.
      const next = new URL(Buffer.from(location, "latin1").toString(), target).href;
      if (options.method === "POST") return httpError(r.statusCode, `${reason}: moved to ${next}`, bytes);
      if (hops === MAX_REDIRECTS) return httpError(r.statusCode, `${reason} - too many redirects`, bytes);
      verdict = await gitGuard(next, guard);
      if (verdict.motif) return httpError(r.statusCode, `SSRF blocked redirect: ${verdict.motif}`, bytes);
      if (shouldDropCredentials(current, next))
        headers = Object.fromEntries(
          Object.entries(headers).filter(([k]) => !SECRET_HEADERS.has(k.toLowerCase())),
        );
      current = next;
    }
  } catch (e) {
    return networkError(e);
  }
}
