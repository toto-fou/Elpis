// SPDX-License-Identifier: MIT
/** packages/common/src/adresse-ip.ts — IP addresses: strict parsing, canonical form, predicates and networks. */
import { isIP } from "node:net";

import { trimChars } from "./text-slicing";

export interface AdresseIp {
  version: 4 | 6;
  valeur: bigint;
  zone: string | null;
}

export interface Reseau {
  version: 4 | 6;
  adresse: bigint;
  masque: bigint;
}

const CHIFFRES = /^[0-9]+$/u;
const UNS = { 4: (1n << 32n) - 1n, 6: (1n << 128n) - 1n } as const;

const octets = (text: string): bigint => text.split(".").reduce((n, o) => (n << 8n) | BigInt(o), 0n);

/** Value of an IPv6 text that `isIP` accepted: hextets around at most one `::`, the last 32 bits possibly dotted. */
function ipv6Value(text: string): bigint {
  const cut = text.lastIndexOf(":") + 1;
  const v4 = text.includes(".") ? octets(text.slice(cut)) : null;
  const hex =
    v4 === null ? text : `${text.slice(0, cut)}${(v4 >> 16n).toString(16)}:${(v4 & 0xffffn).toString(16)}`;
  const [head = "", rest] = hex.split("::");
  const words = (s: string): string[] => (s ? s.split(":") : []);
  const left = words(head);
  const right = rest === undefined ? [] : words(rest);
  const fill = Array<string>(8 - left.length - right.length).fill("0");
  return [...left, ...fill, ...right].reduce((n, h) => (n << 16n) | BigInt(`0x${h}`), 0n);
}

/** `ip_address(text)` without raising: `isIP` validates; the zone (`%…`, non-empty, without `%` or `/`) is split off first. */
export function adresseIpOuNul(text: string): AdresseIp | null {
  const cut = text.indexOf("%");
  const address = cut < 0 ? text : text.slice(0, cut);
  const zone = cut < 0 ? null : text.slice(cut + 1);
  if (zone !== null && (zone === "" || /[%/]/u.test(zone))) return null;
  const version = isIP(address);
  if (version === 4 && zone === null) return { version: 4, valeur: octets(address), zone };
  if (version === 6) return { version: 6, valeur: ipv6Value(address), zone };
  return null;
}

function masqueIp(version: 4 | 6, prefixe: number): bigint {
  const bits = BigInt(version === 4 ? 32 : 128);
  return UNS[version] ^ ((1n << (bits - BigInt(prefixe))) - 1n);
}

/** Longueur de préfixe d'un masque `1*0*`, ou null. */
function prefixeDeMasque(v: bigint, version: 4 | 6): number | null {
  const bits = version === 4 ? 32 : 128;
  for (let p = 0; p <= bits; p++) if (masqueIp(version, p) === v) return p;
  return null;
}

/** `ip_network(s, strict=False)`: decimal ASCII prefix, or (IPv4) dotted netmask or hostmask; host bits cleared. */
export function parseNetwork(s: string): Reseau | null {
  const parts = s.split("/");
  if (parts.length > 2) return null;
  const [text = "", suffix] = parts;
  const a = adresseIpOuNul(text);
  if (a === null) return null;
  const bits = a.version === 4 ? 32 : 128;
  let prefix: number | null = suffix === undefined ? bits : null;
  if (suffix !== undefined && CHIFFRES.test(suffix)) {
    if (Number(suffix) <= bits) prefix = Number(suffix);
  } else if (suffix !== undefined && a.version === 4) {
    const m = adresseIpOuNul(suffix);
    if (m?.version === 4) prefix = prefixeDeMasque(m.valeur, 4) ?? prefixeDeMasque(m.valeur ^ UNS[4], 4);
  }
  if (prefix === null) return null;
  const mask = masqueIp(a.version, prefix);
  return { version: a.version, adresse: a.valeur & mask, masque: mask };
}

/** Networks of a list, in order; an entry that reads as none is left out. */
export function parseNetworks(entries: readonly unknown[]): Reseau[] {
  return entries.flatMap((x) => (typeof x === "string" ? (parseNetwork(x) ?? []) : []));
}

export function dansReseau(a: AdresseIp, r: Reseau): boolean {
  return a.version === r.version && (a.valeur & r.masque) === r.adresse;
}

function reseaux(...specs: string[]): Reseau[] {
  return specs.map((s) => parseNetwork(s) as Reseau);
}

const V4 = {
  privees: reseaux(
    "0.0.0.0/8",
    "10.0.0.0/8",
    "127.0.0.0/8",
    "169.254.0.0/16",
    "172.16.0.0/12",
    "192.0.0.0/24",
    "192.0.0.170/31",
    "192.0.2.0/24",
    "192.168.0.0/16",
    "198.18.0.0/15",
    "198.51.100.0/24",
    "203.0.113.0/24",
    "240.0.0.0/4",
    "255.255.255.255/32",
  ),
  exceptions: reseaux("192.0.0.9/32", "192.0.0.10/32"),
  partagee: reseaux("100.64.0.0/10"),
  boucle: reseaux("127.0.0.0/8"),
  lienLocal: reseaux("169.254.0.0/16"),
  multicast: reseaux("224.0.0.0/4"),
  reservees: reseaux("240.0.0.0/4"),
};

const V6 = {
  privees: reseaux(
    "::1/128",
    "::/128",
    "::ffff:0.0.0.0/96",
    "64:ff9b:1::/48",
    "100::/64",
    "2001::/23",
    "2001:db8::/32",
    "2002::/16",
    "3fff::/20",
    "fc00::/7",
    "fe80::/10",
  ),
  exceptions: reseaux(
    "2001:1::1/128",
    "2001:1::2/128",
    "2001:3::/32",
    "2001:4:112::/48",
    "2001:20::/28",
    "2001:30::/28",
  ),
  lienLocal: reseaux("fe80::/10"),
  multicast: reseaux("ff00::/8"),
  reservees: reseaux(
    "::/8",
    "100::/8",
    "200::/7",
    "400::/6",
    "800::/5",
    "1000::/4",
    "4000::/3",
    "6000::/3",
    "8000::/3",
    "a000::/3",
    "c000::/3",
    "e000::/4",
    "f000::/5",
    "f800::/6",
    "fe00::/9",
  ),
};

const dansUn = (a: AdresseIp, liste: readonly Reseau[]): boolean => liste.some((r) => dansReseau(a, r));

/** `IPv6Address.ipv4_mapped` : l'IPv4 de `::ffff:a.b.c.d`, sinon null. */
export function ipv4Mappee(a: AdresseIp): AdresseIp | null {
  if (a.version !== 6 || a.valeur >> 32n !== 0xffffn) return null;
  return { version: 4, valeur: a.valeur & 0xffffffffn, zone: null };
}

/** Address of a text without its brackets and zone, a mapped IPv4 given as IPv4. */
export function bareIp(text: string): AdresseIp | null {
  const a = adresseIpOuNul(trimChars(text || "", "[]").split("%")[0] ?? "");
  return a === null ? null : (ipv4Mappee(a) ?? a);
}

/** IPv6 predicate answered by the encapsulated IPv4 when there is one. */
function selonMappee(a: AdresseIp, f: (x: AdresseIp) => boolean, v6: () => boolean): boolean {
  const m = ipv4Mappee(a);
  return m !== null ? f(m) : v6();
}

export function estPriveeIp(a: AdresseIp): boolean {
  const t = a.version === 4 ? V4 : V6;
  return selonMappee(a, estPriveeIp, () => dansUn(a, t.privees) && !dansUn(a, t.exceptions));
}

export function estGlobaleIp(a: AdresseIp): boolean {
  if (a.version === 4) return !dansUn(a, V4.partagee) && !estPriveeIp(a);
  return selonMappee(a, estGlobaleIp, () => !estPriveeIp(a));
}

export function estBoucleIp(a: AdresseIp): boolean {
  if (a.version === 4) return dansUn(a, V4.boucle);
  return selonMappee(a, estBoucleIp, () => a.valeur === 1n);
}

export function estLienLocalIp(a: AdresseIp): boolean {
  if (a.version === 4) return dansUn(a, V4.lienLocal);
  return selonMappee(a, estLienLocalIp, () => dansUn(a, V6.lienLocal));
}

export function estNonSpecifieeIp(a: AdresseIp): boolean {
  if (a.version === 4) return a.valeur === 0n;
  return selonMappee(a, estNonSpecifieeIp, () => a.valeur === 0n);
}

export function estMulticastIp(a: AdresseIp): boolean {
  if (a.version === 4) return dansUn(a, V4.multicast);
  return selonMappee(a, estMulticastIp, () => dansUn(a, V6.multicast));
}

export function estReserveeIp(a: AdresseIp): boolean {
  if (a.version === 4) return dansUn(a, V4.reservees);
  return selonMappee(a, estReserveeIp, () => dansUn(a, V6.reservees));
}

/** `str(address)`: dotted IPv4; IPv6 as the WHATWG serializer writes it, a mapped IPv4 dotted; then the zone. */
export function texteIp(a: AdresseIp): string {
  if (a.version === 4) return [24n, 16n, 8n, 0n].map((d) => String((a.valeur >> d) & 0xffn)).join(".");
  const zone = a.zone ? `%${a.zone}` : "";
  const m = ipv4Mappee(a);
  if (m !== null) return `::ffff:${texteIp(m)}${zone}`;
  const hextets = Array.from({ length: 8 }, (_, i) =>
    ((a.valeur >> BigInt(112 - 16 * i)) & 0xffffn).toString(16),
  );
  return `${new URL(`http://[${hextets.join(":")}]/`).hostname.slice(1, -1)}${zone}`;
}
