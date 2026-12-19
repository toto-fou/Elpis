// SPDX-License-Identifier: MIT
/** packages/security/src/ssrf.ts — garde SSRF des URL distantes (shared_infra/git/ssrf.py) : schéma, identifiants, hôtes internes, adresses résolues. */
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

const HOTES_BOUCLE: ReadonlySet<string> = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
]);

/** Schémas d'un remote git (clone, fetch, push, pull), source unique des routes et des outils. */
export const GIT_REMOTE_SCHEMES: ReadonlySet<string> = new Set(["http", "https", "git"]);

/** `socket.getaddrinfo(hote, port)` : adresses dans l'ordre du système ; lève si le nom ne se résout pas. */
export type Resolveur = (hote: string, port: number | null) => Promise<string[]>;

export interface OptionsGardeUrl {
  allowSchemes?: Iterable<string>;
  allowHosts?: Iterable<string>;
  criticalOnly?: boolean;
  resoudre?: Resolveur;
}

/** Addresses of a host name, in the order of the system. */
export async function resoudreSysteme(hote: string): Promise<string[]> {
  return (await lookup(hote, { all: true, order: "verbatim" })).map((r) => r.address);
}

/** Loopback, link-local (metadata), unspecified or multicast; an embedded IPv4 is judged by its IPv4. */
export function adresseCritique(ip: AdresseIp): boolean {
  return estBoucleIp(ip) || estLienLocalIp(ip) || estNonSpecifieeIp(ip) || estMulticastIp(ip);
}

/** The IPv4 addresses an IPv6 address carries: NAT64 `64:ff9b::/96`, the IPv4-compatible `::a.b.c.d`, 6to4 `2002::/16`, and Teredo `2001::/32` (server and obfuscated client). */
function embeddedIpv4(ip: AdresseIp): AdresseIp[] {
  if (ip.version !== 6) return [];
  const v4 = (valeur: bigint): AdresseIp => ({ version: 4, valeur: valeur & 0xffffffffn, zone: null });
  const top32 = ip.valeur >> 96n;
  const found: AdresseIp[] = [];
  if (ip.valeur >> 32n === 0x64ff9b0000000000000000n || ip.valeur >> 32n === 0n) found.push(v4(ip.valeur));
  if (ip.valeur >> 112n === 0x2002n) found.push(v4(ip.valeur >> 80n));
  if (top32 === 0x20010000n) found.push(v4(ip.valeur >> 64n), v4(~ip.valeur));
  return found;
}

/** Strict : tout ce qui n'est pas globalement routable ; `criticalOnly` : `adresseCritique` ; dans les deux cas, une IPv4 portée par l'adresse est jugée comme une adresse IPv4. */
function ipBloquee(ip: AdresseIp, critique: boolean): boolean {
  const own = critique ? adresseCritique(ip) : !estGlobaleIp(ip);
  return own || embeddedIpv4(ip).some((v4) => (critique ? adresseCritique(v4) : !estGlobaleIp(v4)));
}

/** `block_remote_url_reason` : motif de blocage, ou `null` si l'URL est sûre ; un port illisible lève comme `p.port`. */
export async function blockRemoteUrlReason(
  url: string,
  options: OptionsGardeUrl = {},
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
  const permis = new Set([...(options.allowHosts ?? [])].filter(Boolean).map((h) => h.toLowerCase()));
  const portUrl = port(p);
  const name = host.includes(":") ? `[${host}]` : host;
  const candidats = [name, ...(portUrl ? [`${name}:${portUrl}`] : [])];
  const autorise = candidats.some((c) => permis.has(c));
  const schemas = new Set([...(options.allowSchemes ?? ["https"])].map((s) => s.toLowerCase()));
  if (autorise) for (const s of GIT_REMOTE_SCHEMES) schemas.add(s);
  if (!schemas.has(scheme)) return `scheme_not_allowed (${scheme || "empty"})`;
  if (autorise) return null;
  const critique = options.criticalOnly === true;
  const litterale = adresseIpOuNul(host);
  if (litterale !== null) return ipBloquee(litterale, critique) ? `blocked_ip (${texteIp(litterale)})` : null;
  if (HOTES_BOUCLE.has(host)) return `blocked_host (${host})`;
  if (!critique) {
    for (const suffixe of INTERNAL_SUFFIXES)
      if (host === suffixe.slice(1) || host.endsWith(suffixe)) return `internal_suffix (${suffixe})`;
  }
  let adresses: string[];
  try {
    adresses = await (options.resoudre ?? resoudreSysteme)(host, portUrl || null);
  } catch (e) {
    traceFailure("ssrf: host resolution failed", e, isResolutionFailure);
    return "unresolvable_host";
  }
  for (const brute of adresses) {
    const ip = adresseIpOuNul(brute);
    if (ip !== null && ipBloquee(ip, critique)) return `resolves_to_blocked (${texteIp(ip)})`;
  }
  return null;
}
