// SPDX-License-Identifier: MIT
/** apps/core/src/git/http.ts — JSON client of the git APIs: JSON GET or POST, redirects followed like urllib, SSRF guard on every hop over pinned addresses, credentials never sent to another host; never throws. */
import type { LookupFunction } from "node:net";
import { createSecureContext } from "node:tls";
import type { SecureContext } from "node:tls";

import { Agent, request } from "undici";
import type { Dispatcher } from "undici";

import {
  hostname,
  port,
  quoteLatin1,
  urljoin,
  urlparse,
  urlsplit,
  urlunparse,
  bestEffort,
  safeSlice,
} from "@elpis/common";
import type { Dict } from "@elpis/common";
import { autoritesTls } from "@elpis/http";
import { cibleNonAmbigue } from "@elpis/security";
import type { Resolveur } from "@elpis/security";

import { gitGuard } from "./guard";

const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);
// Content headers dropped when a redirect turns a POST into a GET (as urllib does).
const CONTENT_HEADERS: ReadonlySet<string> = new Set(["content-length", "content-type"]);
const MAX_REDIRECTS = 10;
const MAX_REPEATS = 4;
const INF_MSG =
  "The HTTP server returned a redirect error that would lead to an infinite loop.\nThe last 30x error message was:\n";
// Headers carrying a credential: dropped when a redirect changes host or goes from https to http.
const SECRET_HEADERS: ReadonlySet<string> = new Set(["authorization", "private-token"]);
const DECODER = new TextDecoder("utf-8", { ignoreBOM: true });
export const BODY_LIMIT = 8 * 1024 * 1024;

let secureContext: SecureContext | null = null;

/** TLS context of outgoing calls: the CAs of `autoritesTls()` (internal PKI), built once. */
function tlsContext(): SecureContext {
  secureContext ??= createSecureContext({ ca: [...autoritesTls()] });
  return secureContext;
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

/** `lookup` of the connection: only the addresses the guard validated for this name, without a new resolution. */
function pinnedLookup(pinned: ReadonlyMap<string, readonly string[]>): LookupFunction {
  return (host, options, callback) => {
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
}

function decode(bytes: Buffer): string {
  return DECODER.decode(bytes);
}

/** The reply as JSON, `{}` when empty, `{"_raw": <first 500 characters>}` when it is not JSON. */
function jsonBody(bytes: Buffer): unknown {
  const raw = decode(bytes);
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch (e) {
    if (e instanceof SyntaxError) return { _raw: safeSlice(raw, 0, 500) };
    throw e;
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

const NETWORK_ERRORS: Readonly<Record<string, string>> = {
  ENOTFOUND: "name or service not known",
  EAI_AGAIN: "temporary failure in name resolution",
  ECONNREFUSED: "connection refused",
  EHOSTUNREACH: "no route to host",
  ENETUNREACH: "network is unreachable",
  UND_ERR_CONNECT_TIMEOUT: "timed out",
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
  if (/CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO_|HOSTNAME|ALTNAME/u.test(c))
    return {
      ok: false,
      status: 0,
      error: `Network: [SSL: CERTIFICATE_VERIFY_FAILED] certificate verify failed: ${e instanceof Error ? e.message : String(e)}`,
    };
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
  readonly timeout?: number;
  readonly ssrfAllowHosts?: Iterable<string>;
  readonly ssrfAllowSchemes?: Iterable<string>;
  /** First hop judged as `criticalOnly` (an already validated connector `api_base`, LAN allowed); redirects stay strict. */
  readonly ssrfCriticalOnly?: boolean;
  /** DNS resolution (default: system), once per request, addresses pinned for the connection. */
  readonly resoudre?: Resolveur;
}

const TOO_LARGE: Dict = { ok: false, status: 0, error: "Network: response of more than 8 MiB refused" };

/** `{ok, status, body}` or `{ok: false, status, body?, error}`; SSRF guard before every request, redirects included; a POST redirected with 301-303 becomes a GET without body, with 307-308 an HTTP error (urllib). */
export async function httpJson(url: string, options: HttpOptions = {}): Promise<Dict> {
  const guard = {
    allowSchemes: [...(options.ssrfAllowSchemes ?? ["https"])],
    allowHosts: [...(options.ssrfAllowHosts ?? [])],
    ...(options.resoudre ? { resoudre: options.resoudre } : {}),
  };
  let headers: Record<string, string> = {
    Accept: "application/json",
    "User-Agent": "elpis-git/1",
    ...options.headers,
  };
  let method = options.method ?? "GET";
  let payload: string | undefined;
  if (options.body !== undefined) {
    payload = JSON.stringify(options.body);
    if (!Object.keys(headers).some((k) => k.toLowerCase() === "content-type"))
      headers["Content-Type"] = "application/json";
  }
  const ms = (options.timeout ?? 12) * 1000;
  const pinned = new Map<string, readonly string[]>();
  const visited = new Map<string, number>();
  let current = url;
  let agent: Agent | undefined;
  try {
    let verdict = await gitGuard(current, { ...guard, criticalOnly: options.ssrfCriticalOnly === true });
    if (verdict.motif) return { ok: false, status: 0, error: `blocked: ${verdict.motif}` };
    agent = new Agent({
      connect: { timeout: ms, secureContext: tlsContext(), lookup: pinnedLookup(pinned) },
      headersTimeout: ms,
      bodyTimeout: ms,
      allowH2: false,
    });
    for (;;) {
      const target = whatwgTarget(current);
      if (typeof target === "string") return { ok: false, status: 0, error: target };
      if (verdict.adresses !== null) pinned.set(target.hostname.toLowerCase(), verdict.adresses);
      const r = await request(target, {
        method,
        headers,
        ...(payload === undefined ? {} : { body: payload }),
        dispatcher: agent,
      });
      const bytes = await readBody(r.body);
      if (bytes === null) return TOO_LARGE;
      const reason = (r.statusText || "").trim();
      if (r.statusCode >= 200 && r.statusCode < 300)
        return { ok: true, status: r.statusCode, body: jsonBody(bytes) };
      const location = REDIRECT_STATUSES.has(r.statusCode)
        ? (firstValue(r.headers["location"]) ?? firstValue(r.headers["uri"]))
        : undefined;
      if (location === undefined) return httpError(r.statusCode, reason, bytes);
      const parts = urlparse(location);
      if (!["http", "https", "ftp", ""].includes(parts.scheme))
        return httpError(r.statusCode, `${reason} - Redirection to url '${location}' is not allowed`, bytes);
      if (!parts.path && parts.netloc) parts.path = "/";
      const next = urljoin(current, quoteLatin1(urlunparse(parts)));
      verdict = await gitGuard(next, guard);
      if (verdict.motif) return httpError(r.statusCode, `SSRF blocked redirect: ${verdict.motif}`, bytes);
      if (method === "POST") {
        if (r.statusCode === 307 || r.statusCode === 308) return httpError(r.statusCode, reason, bytes);
        method = "GET";
        payload = undefined;
        headers = Object.fromEntries(
          Object.entries(headers).filter(([k]) => !CONTENT_HEADERS.has(k.toLowerCase())),
        );
      }
      if (shouldDropCredentials(current, next))
        headers = Object.fromEntries(
          Object.entries(headers).filter(([k]) => !SECRET_HEADERS.has(k.toLowerCase())),
        );
      if (visited.size > 0 && ((visited.get(next) ?? 0) >= MAX_REPEATS || visited.size >= MAX_REDIRECTS))
        return httpError(r.statusCode, INF_MSG + reason, bytes);
      visited.set(next, (visited.get(next) ?? 0) + 1);
      current = next;
    }
  } catch (e) {
    return networkError(e);
  } finally {
    await bestEffort("[git] http agent close", async () => agent?.close());
  }
}
