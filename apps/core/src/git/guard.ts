// SPDX-License-Identifier: MIT
/** apps/core/src/git/guard.ts — SSRF guard of git calls: validated addresses reused for the connection, loopback, link-local and the machine's container networks (the sandboxes) refused even for a registered host, unresolved host refused. */
import { lookup } from "node:dns/promises";

import { adresseIpOuNul, hostname, port, texteIp, urlsplit, warnThrottled } from "@elpis/common";
import type { AdresseIp } from "@elpis/common";
import { adresseCritique, blockRemoteUrlReason, hostAddressesRecent, surLaMachine } from "@elpis/security";
import type { HoteMachine, Resolveur } from "@elpis/security";

let forbidden: (ip: AdresseIp) => boolean = adresseCritique;

/** Survey of the machine whose container networks are refused (adjustable by the tests). */
export const gitGuardSettings: { machine: () => Promise<HoteMachine> } = {
  machine: () => hostAddressesRecent(),
};

/** Addresses refused even for a registered host; `null` restores `adresseCritique` (tests only). */
export function setForbiddenAddresses(policy: ((ip: AdresseIp) => boolean) | null): void {
  forbidden = policy ?? adresseCritique;
}

async function systemResolve(host: string): Promise<string[]> {
  return (await lookup(host, { all: true, order: "verbatim" })).map((r) => r.address);
}

interface GitGuardOptions {
  readonly allowSchemes: Iterable<string>;
  readonly allowHosts: Iterable<string>;
  /** LAN allowed, only critical addresses refused (agent tools). */
  readonly criticalOnly?: boolean;
  readonly resoudre?: Resolveur;
}

interface GitVerdict {
  readonly motif: string | null;
  /** Validated addresses of the host name, to reuse for the connection; `null` for a literal IP or a refusal. */
  readonly adresses: readonly string[] | null;
}

const UNRESOLVED: GitVerdict = { motif: "unresolvable_host", adresses: null };

/** `blockRemoteUrlReason` then loopback, link-local and container networks refused for every host; a single resolution, kept; no readable address: `unresolvable_host`. */
export async function gitGuard(url: string, options: GitGuardOptions): Promise<GitVerdict> {
  const resolve: Resolveur = options.resoudre ?? ((h) => systemResolve(h));
  const machine = await gitGuardSettings.machine();
  const refused = (ip: AdresseIp): boolean => forbidden(ip) || surLaMachine(ip, machine).conteneurs;
  const seen: { addresses: string[] | null } = { addresses: null };
  const reason = await blockRemoteUrlReason(url, {
    allowSchemes: options.allowSchemes,
    allowHosts: options.allowHosts,
    criticalOnly: options.criticalOnly === true,
    resoudre: async (h, p) => (seen.addresses = await resolve(h, p)),
  });
  if (reason) return { motif: reason, adresses: null };
  const p = urlsplit(url);
  const literal = adresseIpOuNul((hostname(p) ?? "").toLowerCase());
  if (literal !== null)
    return { motif: refused(literal) ? `blocked_ip (${texteIp(literal)})` : null, adresses: null };
  if (seen.addresses === null) {
    try {
      seen.addresses = await resolve((hostname(p) ?? "").toLowerCase(), port(p) || null);
    } catch (e) {
      warnThrottled("[git] address resolution", e);
      return UNRESOLVED;
    }
  }
  const addresses: string[] = [];
  for (const raw of seen.addresses) {
    const ip = adresseIpOuNul(raw);
    if (ip === null) continue;
    if (refused(ip)) return { motif: `resolves_to_blocked (${texteIp(ip)})`, adresses: null };
    if (!addresses.includes(raw)) addresses.push(raw);
  }
  return addresses.length ? { motif: null, adresses: addresses } : UNRESOLVED;
}
