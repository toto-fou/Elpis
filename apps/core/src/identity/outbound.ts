// SPDX-License-Identifier: MIT
/** apps/core/src/identity/outbound.ts — outgoing client of the identity providers (https): addresses judged then pinned, trust anchors, TLS 1.2 at least, no redirect or proxy, bounded sizes and timeouts. */
import { checkServerIdentity, connect as tlsConnect } from "node:tls";
import type { PeerCertificate, TLSSocket } from "node:tls";

import { adresseIpOuNul, bestEffort, warnThrottled } from "@elpis/common";
import {
  agentEpingle,
  autoritesTls,
  certificatsPem,
  CODE_REFUS,
  fetchPar,
  rechercheEpinglee,
} from "@elpis/http";
import type { JugeHote } from "@elpis/http";
import { resolveSystem } from "@elpis/security";
import type { Resolver } from "@elpis/security";

import { gitGuard } from "../git/guard";

const CONCURRENT_RESOLUTIONS = 2;
const RESOLUTION_TIMEOUT_MS = 5_000;

const CONNECT_TIMEOUT_MS = 5_000;
const TOTAL_TIMEOUT_MS = 10_000;
const MAX_SIZE = 1024 * 1024;

export type OutboundCode =
  | "ca_illisible"
  | "magasin_illisible"
  | "pas_tls"
  | "adresse_refusee"
  | "resolution"
  | "refusee"
  | "delai"
  | "cert_expire"
  | "cert_futur"
  | "ca_inconnue"
  | "auto_signe"
  | "nom_certificat"
  | "version_tls"
  | "tls"
  | "redirection"
  | "taille"
  | "schema"
  | "reseau";

/** Outgoing client failure: a closed code, never a third party's message. */
export class OutboundError extends Error {
  readonly code: OutboundCode;
  readonly elpisSansSan: boolean;

  constructor(code: OutboundCode, noSan = false) {
    super(code);
    this.name = "ErreurSortant";
    this.code = code;
    this.elpisSansSan = noSan;
  }
}

/** Settings of a call; resolution, judge, store and limits are injected only through this parameter (never read from a configuration or the environment), and limits can only tighten. */
export interface OutboundOptions {
  /** Authorities pasted by the provider: when present, they alone are trusted. */
  readonly caPem?: string;
  readonly resolve?: Resolver;
  readonly juger?: JugeHote;
  readonly magasin?: readonly string[];
  readonly delaiConnexionMs?: number;
  readonly delaiTotalMs?: number;
  readonly tailleMax?: number;
  /** Deadline of the work in progress: no resolution or connection starts once raised. */
  readonly signal?: AbortSignal;
}

interface ResolutionOptions {
  readonly search?: (host: string) => Promise<string[]>;
  readonly delayMs?: number;
  readonly concurrent?: number;
}

/** Resolver with a fixed timeout and at most N system lookups in flight (the busy thread is returned only when the lookup really ends): the shared thread pool does not saturate. */
export function createBoundedResolution(o: ResolutionOptions = {}): Resolver {
  const search = o.search ?? resolveSystem;
  const delay = o.delayMs ?? RESOLUTION_TIMEOUT_MS;
  const maximum = o.concurrent ?? CONCURRENT_RESOLUTIONS;
  let inFlight = 0;
  const waiting: (() => void)[] = [];
  const failure = (): Error => Object.assign(new Error("resolution"), { code: "EAI_AGAIN" });
  const acquire = (): Promise<void> => {
    if (inFlight < maximum) {
      inFlight += 1;
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      const wake = (): void => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        waiting.splice(waiting.indexOf(wake), 1);
        reject(failure());
      }, delay);
      waiting.push(wake);
    });
  };
  const release = (): void => {
    const next = waiting.shift();
    if (next === undefined) inFlight -= 1;
    else next();
  };
  return async (host) => {
    await acquire();
    const work = Promise.resolve()
      .then(() => search(host))
      .finally(release);
    let timer: NodeJS.Timeout | undefined;
    const limit = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(failure()), delay);
    });
    try {
      return await Promise.race([work, limit]);
    } finally {
      clearTimeout(timer);
    }
  };
}

const outgoingResolution = createBoundedResolution();

/** Production judge: addresses judged by `gitGuard` (local network allowed; loopback, link-local, unspecified and multicast refused), a single time-bounded resolution, validated addresses returned. */
export function outboundHostJudge(resolve: Resolver = outgoingResolution): JugeHote {
  return async (host, port) => {
    const url = `https://${host.includes(":") ? `[${host}]` : host}:${port}/`;
    const v = await gitGuard(url, {
      allowSchemes: ["https"],
      allowHosts: [],
      criticalOnly: true,
      resolve,
    });
    if (v.reason !== null) return { motif: v.reason, adresses: [] };
    return { motif: null, adresses: v.addresses ?? (adresseIpOuNul(host) !== null ? [host] : []) };
  };
}

function toChain(e: unknown): Error[] {
  const chain: Error[] = [];
  for (let c: unknown = e; c instanceof Error && chain.length < 6; c = c.cause) chain.push(c);
  return chain;
}

const TLS_CODES: Readonly<Record<string, OutboundCode>> = {
  CERT_HAS_EXPIRED: "cert_expire",
  CERT_NOT_YET_VALID: "cert_futur",
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: "ca_inconnue",
  UNABLE_TO_GET_ISSUER_CERT: "ca_inconnue",
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: "ca_inconnue",
  SELF_SIGNED_CERT_IN_CHAIN: "ca_inconnue",
  CERT_UNTRUSTED: "ca_inconnue",
  DEPTH_ZERO_SELF_SIGNED_CERT: "auto_signe",
  ERR_TLS_CERT_ALTNAME_INVALID: "nom_certificat",
  ECONNREFUSED: "refusee",
  ENOTFOUND: "resolution",
  EAI_AGAIN: "resolution",
  ETIMEDOUT: "delai",
  UND_ERR_CONNECT_TIMEOUT: "delai",
  UND_ERR_HEADERS_TIMEOUT: "delai",
  UND_ERR_BODY_TIMEOUT: "delai",
  ERR_SSL_WRONG_VERSION_NUMBER: "pas_tls",
  ERR_SSL_HTTP_REQUEST: "pas_tls",
  ERR_SSL_HTTPS_PROXY_REQUEST: "pas_tls",
  ERR_SSL_UNKNOWN_PROTOCOL: "pas_tls",
  ERR_SSL_PACKET_LENGTH_TOO_LONG: "pas_tls",
  ERR_SSL_TLSV1_ALERT_PROTOCOL_VERSION: "version_tls",
  ERR_SSL_UNSUPPORTED_PROTOCOL: "version_tls",
  ERR_SSL_NO_PROTOCOLS_AVAILABLE: "version_tls",
  ERR_SSL_TLSV1_ALERT_INSUFFICIENT_SECURITY: "version_tls",
  [CODE_REFUS]: "adresse_refusee",
};

/** Closed code of a Node or undici network or TLS error; only its `code` or name is read, never its message. */
export function classifyError(e: unknown): OutboundCode {
  for (const x of toChain(e)) {
    if (x instanceof OutboundError) return x.code;
    const code = (x as { code?: unknown }).code;
    if (typeof code === "string") {
      const known = TLS_CODES[code];
      if (known !== undefined) return known;
      if (/^ERR_(SSL|TLS)_/u.test(code)) return "tls";
    }
    if (x.name === "TimeoutError" || x.name === "AbortError") return "delai";
  }
  return "reseau";
}

function anchors(o: OutboundOptions): readonly string[] {
  const pasted = o.caPem ?? "";
  const isPasted = pasted.trim() !== "";
  try {
    return isPasted ? certificatsPem(pasted) : (o.magasin ?? autoritesTls());
  } catch {
    throw new OutboundError(isPasted ? "ca_illisible" : "magasin_illisible");
  }
}

function clamp(value: number | undefined, maximum: number): number {
  return value !== undefined && value > 0 ? Math.min(value, maximum) : maximum;
}

/** Accepted suites: forward-secret key exchange and authenticated encryption only. */
const TLS_SUITES = [
  "TLS_AES_256_GCM_SHA384",
  "TLS_CHACHA20_POLY1305_SHA256",
  "TLS_AES_128_GCM_SHA256",
  "ECDHE-ECDSA-AES256-GCM-SHA384",
  "ECDHE-RSA-AES256-GCM-SHA384",
  "ECDHE-ECDSA-CHACHA20-POLY1305",
  "ECDHE-RSA-CHACHA20-POLY1305",
  "ECDHE-ECDSA-AES128-GCM-SHA256",
  "ECDHE-RSA-AES128-GCM-SHA256",
  "DHE-RSA-AES256-GCM-SHA384",
  "DHE-RSA-AES128-GCM-SHA256",
].join(":");

const WILDCARD_ALLOWED = /^\*\.[^*.]+(?:\.[^*.]+)+$/u;
const NAME_INVALID = "ERR_TLS_CERT_ALTNAME_INVALID";

/** Entries of the subjectAltName as Node writes it (`, ` outside a quoted value); `null` when quotes do not close. */
function sanEntries(san: string): string[] | null {
  const entries: string[] = [];
  let start = 0;
  let inQuotes = false;
  for (let i = 0; i < san.length; i++) {
    const c = san[i];
    if (inQuotes && c === "\\") i++;
    else if (c === '"') inQuotes = !inQuotes;
    else if (!inQuotes && c === "," && san[i + 1] === " ") {
      entries.push(san.slice(start, i));
      start = i + 2;
      i++;
    }
  }
  if (inQuotes) return null;
  entries.push(san.slice(start));
  return entries;
}

/** A DNS entry is kept only without quotes (no host name needs them) and, with a wildcard, only in the allowed form. */
function isAllowedEntry(e: string): boolean {
  if (!e.startsWith("DNS:")) return true;
  const name = e.slice(4);
  return !name.includes('"') && (!name.includes("*") || WILDCARD_ALLOWED.test(name));
}

/** True when the error comes from a certificate without a subjectAltName extension. */
export function lacksAlternativeName(e: unknown): boolean {
  return toChain(e).some((x) => (x as { elpisSansSan?: unknown }).elpisSansSan === true);
}

/** Server name per RFC 9525: subjectAltName mandatory (the CN is never read), wildcard allowed only as the whole left label with two labels behind it, comparison delegated to Node on a cleaned certificate. */
export function checkServerName(host: string, cert: PeerCertificate): Error | undefined {
  const san = (cert as { subjectaltname?: unknown }).subjectaltname;
  if (typeof san !== "string" || san.trim() === "")
    return Object.assign(new Error("subjectAltName absent"), { code: NAME_INVALID, elpisSansSan: true });
  const unreadable = Object.assign(new Error("subjectAltName unreadable"), { code: NAME_INVALID });
  const entries = sanEntries(san);
  if (entries === null) return unreadable;
  try {
    return checkServerIdentity(host, {
      ...cert,
      subject: undefined,
      subjectaltname: entries.filter(isAllowedEntry).join(", "),
    } as unknown as PeerCertificate);
  } catch (e) {
    warnThrottled("[sso] certificate identity check failed, refusing", e);
    return unreadable;
  }
}

function tlsOptions(o: OutboundOptions): {
  ca: string[];
  ciphers: string;
  minVersion: "TLSv1.2";
  minDHSize: 2048;
  rejectUnauthorized: true;
  checkServerIdentity: typeof checkServerName;
  timeout: number;
  maxCachedSessions: 0;
} {
  return {
    ca: [...anchors(o)],
    ciphers: TLS_SUITES,
    minVersion: "TLSv1.2",
    minDHSize: 2048,
    rejectUnauthorized: true,
    checkServerIdentity: checkServerName,
    timeout: clamp(o.delaiConnexionMs, CONNECT_TIMEOUT_MS),
    maxCachedSessions: 0,
  };
}

export interface ClientHttps {
  /** `fetch` whose every connection is judged and pinned; a 3xx reply, a body over 1 MiB or an exceeded timeout throws `OutboundError`. */
  readonly fetch: typeof globalThis.fetch;
  fermer(): Promise<void>;
}

function urlOf(input: Parameters<typeof globalThis.fetch>[0]): string {
  return typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
}

async function readBounded(rep: Response, max: number): Promise<Uint8Array<ArrayBuffer>> {
  const announced = Number(rep.headers.get("content-length"));
  if (Number.isFinite(announced) && announced > max) {
    await bestEffort("[sso] response body cancel", async () => rep.body?.cancel());
    throw new OutboundError("taille");
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = rep.body?.getReader();
  while (reader !== undefined) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await bestEffort("[sso] response reader cancel", () => reader.cancel());
      throw new OutboundError("taille");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const m of chunks) {
    out.set(m, offset);
    offset += m.byteLength;
  }
  return out;
}

const NO_BODY = new Set([101, 204, 205, 304]);

/** https client: `https:` only, no redirect followed, no environment proxy, HTTP/1.1, body read in full under 1 MiB, total timeout of 10 s. */
export function httpsClient(o: OutboundOptions = {}): ClientHttps {
  const total = clamp(o.delaiTotalMs, TOTAL_TIMEOUT_MS);
  const max = clamp(o.tailleMax, MAX_SIZE);
  const agent = agentEpingle(
    o.juger ?? outboundHostJudge(o.resolve),
    { ...tlsOptions(o), allowH2: false },
    {
      allowH2: false,
      headersTimeout: total,
      bodyTimeout: total,
    },
  );
  const firewall = fetchPar(agent);
  const f: typeof globalThis.fetch = async (input, init) => {
    try {
      if (!URL.canParse(urlOf(input))) throw new OutboundError("schema");
      const u = new URL(urlOf(input));
      if (u.protocol !== "https:" || u.username !== "" || u.password !== "")
        throw new OutboundError("schema");
      const signal = AbortSignal.any([
        AbortSignal.timeout(total),
        ...(o.signal ? [o.signal] : []),
        ...(init?.signal ? [init.signal] : []),
      ]);
      const rep = await firewall(input, { ...init, redirect: "manual", signal });
      if ((rep.status >= 300 && rep.status < 400) || rep.type === "opaqueredirect") {
        await bestEffort("[sso] response body cancel", async () => rep.body?.cancel());
        throw new OutboundError("redirection");
      }
      const bytes = await readBounded(rep, max);
      return new Response(NO_BODY.has(rep.status) ? null : bytes, {
        status: rep.status,
        statusText: rep.statusText,
        headers: rep.headers,
      });
    } catch (e) {
      throw e instanceof OutboundError ? e : new OutboundError(classifyError(e), lacksAlternativeName(e));
    }
  };
  return { fetch: f, fermer: () => agent.close() };
}

interface PresentedCertificate {
  readonly sujet: string;
  readonly emetteur: string;
  /** Seconds since the epoch. */
  readonly valide_du: number;
  readonly valide_au: number;
  readonly version_tls: string;
  readonly adresse: string;
}

const CONTROL_CHARS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

/** Name of a presented certificate field, without control or formatting characters or line separators, bounded to 120 characters. */
export function shortName(field: unknown): string {
  const o = (field ?? {}) as Record<string, unknown>;
  const v = o["CN"] ?? o["O"];
  const text = Array.isArray(v) ? String(v[0] ?? "") : typeof v === "string" ? v : "";
  return text.replace(CONTROL_CHARS, "?").slice(0, 120);
}

function openTls(
  host: string,
  port: number,
  judge: JugeHote,
  options: ReturnType<typeof tlsOptions>,
  signal: AbortSignal | undefined,
): Promise<TLSSocket> {
  const literal = adresseIpOuNul(host) !== null;
  return new Promise<TLSSocket>((resolve, reject) => {
    let finished = false;
    let socket: TLSSocket | undefined;
    const fail = (code: OutboundCode, noSan = false): void => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onDeadline);
      socket?.destroy();
      reject(new OutboundError(code, noSan));
    };
    const onDeadline = (): void => fail("delai");
    const timer = setTimeout(onDeadline, options.timeout);
    signal?.addEventListener("abort", onDeadline, { once: true });
    if (signal?.aborted) {
      onDeadline();
      return;
    }
    judge(host, port).then(
      (v) => {
        if (finished) return;
        if (signal?.aborted) return onDeadline();
        if (v.motif !== null || v.adresses.length === 0) return fail("adresse_refusee");
        socket = tlsConnect({
          host: host,
          port,
          servername: literal ? undefined : host,
          lookup: rechercheEpinglee(v.adresses),
          ca: options.ca,
          ciphers: options.ciphers,
          minVersion: options.minVersion,
          minDHSize: options.minDHSize,
          rejectUnauthorized: options.rejectUnauthorized,
          checkServerIdentity: options.checkServerIdentity,
        });
        socket.on("error", (e) => fail(classifyError(e), lacksAlternativeName(e)));
        socket.once("secureConnect", () => {
          if (finished) return;
          if (socket?.authorized !== true) return fail("tls");
          finished = true;
          clearTimeout(timer);
          signal?.removeEventListener("abort", onDeadline);
          resolve(socket);
        });
      },
      (e: unknown) => fail(classifyError(e)),
    );
  });
}

/** Raw TLS connection (TLS step of a provider test), without ALPN: same judge, same pinned addresses, same anchors, same verification; returns the socket (only if `authorized`) and what the presented certificate lets us describe. */
export async function openTlsConnection(
  host: string,
  port: number,
  o: OutboundOptions = {},
): Promise<{ socket: TLSSocket; certificat: PresentedCertificate }> {
  const options = tlsOptions(o);
  const bare = host.replace(/^\[(.*)\]$/su, "$1");
  const socket = await openTls(bare, port, o.juger ?? outboundHostJudge(o.resolve), options, o.signal);
  const c = socket.getPeerCertificate();
  const certificate: PresentedCertificate = {
    sujet: shortName(c.subject),
    emetteur: shortName(c.issuer),
    valide_du: Math.floor(Date.parse(c.valid_from) / 1000),
    valide_au: Math.floor(Date.parse(c.valid_to) / 1000),
    version_tls: socket.getProtocol() ?? "",
    adresse: socket.remoteAddress ?? "",
  };
  return { socket, certificat: certificate };
}
