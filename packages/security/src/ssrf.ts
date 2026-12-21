// SPDX-License-Identifier: MIT
/** packages/security/src/ssrf.ts — SSRF guard for remote URLs: scheme, credentials, internal hosts, resolved addresses. */
import { lookup } from "node:dns/promises";

import {
  adresseIpOuNul,
  estBoucleIp,
  estGlobaleIp,
  estLienLocalIp,
  estMulticastIp,
  estNonSpecifieeIp,
  hostname,
  port,
  texteIp,
  urlsplit,
} from "@elpis/common";
import type { AdresseIp, UrlDecoupee } from "@elpis/common";
import { INTERNAL_SUFFIXES } from "@elpis/common/repo-url";

import { traceFailure } from "./trace";

/** DNS failures (getaddrinfo codes) and the resolver's own "name not known" error. */
const isResolutionFailure = (e: unknown): boolean =>
  e instanceof Error &&
  (/^(ENOTFOUND|ENODATA|EAI_|ESERVFAIL|ETIMEOUT|ECONNREFUSED)/u.test(
    String((e as { code?: unknown }).code ?? ""),
  ) ||
    /not known/iu.test(e.message));

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
]);

/** Schemes of a git remote (clone, fetch, push, pull), single source of the routes and the tools. */
export const GIT_REMOTE_SCHEMES: ReadonlySet<string> = new Set(["http", "https", "git"]);

/** Addresses of a host in the order of the system; throws when the name does not resolve. */
export type Resolveur = (host: string, port: number | null) => Promise<string[]>;

export interface UrlGuardOptions {
  allowSchemes?: Iterable<string>;
  allowHosts?: Iterable<string>;
  criticalOnly?: boolean;
  resoudre?: Resolveur;
}

/** Addresses of a host name, in the order of the system. */
export async function resoudreSysteme(host: string): Promise<string[]> {
  return (await lookup(host, { all: true, order: "verbatim" })).map((r) => r.address);
}

/** Loopback, link-local (metadata), unspecified or multicast; an embedded IPv4 is judged by its IPv4. */
export function adresseCritique(ip: AdresseIp): boolean {
  return estBoucleIp(ip) || estLienLocalIp(ip) || estNonSpecifieeIp(ip) || estMulticastIp(ip);
}

/** The IPv4 addresses an IPv6 address carries: NAT64 `64:ff9b::/96`, the IPv4-compatible `::a.b.c.d`, 6to4 `2002::/16`, and Teredo `2001::/32` (server and obfuscated client). */
function embeddedIpv4(ip: AdresseIp): AdresseIp[] {
  if (ip.version !== 6) return [];
  const v4 = (value: bigint): AdresseIp => ({ version: 4, valeur: value & 0xffffffffn, zone: null });
  const top32 = ip.valeur >> 96n;
  const found: AdresseIp[] = [];
  if (ip.valeur >> 32n === 0x64ff9b0000000000000000n || ip.valeur >> 32n === 0n) found.push(v4(ip.valeur));
  if (ip.valeur >> 112n === 0x2002n) found.push(v4(ip.valeur >> 80n));
  if (top32 === 0x20010000n) found.push(v4(ip.valeur >> 64n), v4(~ip.valeur));
  return found;
}

/** Strict: anything not globally routable; `criticalOnly`: `adresseCritique`; either way, an IPv4 carried by the address is judged as an IPv4 address. */
function isBlocked(ip: AdresseIp, critical: boolean): boolean {
  const own = critical ? adresseCritique(ip) : !estGlobaleIp(ip);
  return own || embeddedIpv4(ip).some((v4) => (critical ? adresseCritique(v4) : !estGlobaleIp(v4)));
}

/** Reason for blocking, or `null` when the URL is safe; an unreadable port throws. */
export async function blockRemoteUrlReason(
  url: string,
  options: UrlGuardOptions = {},
): Promise<string | null> {
  const u = (url || "").trim();
  if (!u) return "empty_url";
  let p: UrlDecoupee;
  try {
    p = urlsplit(u);
  } catch (e) {
    traceFailure("ssrf: URL split refused", e, (x) => x instanceof RangeError);
    return "malformed_url";
  }
  const scheme = p.scheme.toLowerCase();
  if (p.netloc.includes("@")) return "credentials_in_url";
  let host: string;
  try {
    host = (hostname(p) ?? "").toLowerCase();
  } catch (e) {
    traceFailure("ssrf: URL host refused", e, (x) => x instanceof RangeError);
    return "malformed_url";
  }
  if (!host) return "no_host";
  const permitted = new Set([...(options.allowHosts ?? [])].filter(Boolean).map((h) => h.toLowerCase()));
  const portUrl = port(p);
  const name = host.includes(":") ? `[${host}]` : host;
  const candidates = [name, ...(portUrl ? [`${name}:${portUrl}`] : [])];
  const allowed = candidates.some((c) => permitted.has(c));
  const schemes = new Set([...(options.allowSchemes ?? ["https"])].map((s) => s.toLowerCase()));
  if (allowed) for (const s of GIT_REMOTE_SCHEMES) schemes.add(s);
  if (!schemes.has(scheme)) return `scheme_not_allowed (${scheme || "empty"})`;
  if (allowed) return null;
  const critical = options.criticalOnly === true;
  const literal = adresseIpOuNul(host);
  if (literal !== null) return isBlocked(literal, critical) ? `blocked_ip (${texteIp(literal)})` : null;
  if (LOOPBACK_HOSTS.has(host)) return `blocked_host (${host})`;
  if (!critical) {
    for (const suffix of INTERNAL_SUFFIXES)
      if (host === suffix.slice(1) || host.endsWith(suffix)) return `internal_suffix (${suffix})`;
  }
  let addresses: string[];
  try {
    addresses = await (options.resoudre ?? resoudreSysteme)(host, portUrl || null);
  } catch (e) {
    traceFailure("ssrf: host resolution failed", e, isResolutionFailure);
    return "unresolvable_host";
  }
  for (const raw of addresses) {
    const ip = adresseIpOuNul(raw);
    if (ip !== null && isBlocked(ip, critical)) return `resolves_to_blocked (${texteIp(ip)})`;
  }
  return null;
}
