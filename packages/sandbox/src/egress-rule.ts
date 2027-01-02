// SPDX-License-Identifier: MIT
/** packages/sandbox/src/egress-rule.ts — what a network profile lets out of a sandbox, the same for its shell, its browser and its Git relay: the port, the name, then every address of the name; what no rule allows is refused; the verdict carries the addresses to join, never resolved again. */
import {
  bareIp,
  bestEffort,
  dansReseau,
  estGlobaleIp,
  parseNetworks,
  texteIp,
  warnThrottled,
} from "@elpis/common";
import type { AdresseIp, Reseau } from "@elpis/common";
import { METADATA_RANGES } from "@elpis/common/network-ranges";
import { hostAddressesRecent, onMachine, relaySettings } from "@elpis/security";
import type { MachineAddresses } from "@elpis/security";

import { resolveName } from "./egress-names";
import type { NameResolver } from "./egress-names";
import type { EgressAsk } from "./egress-relay";
import type { ProfilReseau } from "./profils";

const METADATA = parseNetworks([...METADATA_RANGES, "fd00:ec2::254", "fd20:ce::254"]);
/** Where there are destinations: IPv4, global and local unicast of IPv6… */
const DESTINATIONS = parseNetworks(["0.0.0.0/0", "2000::/3", "fc00::/7"]);
/** …but this machine from the inside, multicast, reserved addresses, and the IPv6 that carry an IPv4 (Teredo, 6to4 and its relays). */
const NEVER = parseNetworks([
  ...["0.0.0.0/8", "127.0.0.0/8", "192.88.99.0/24", "224.0.0.0/3"],
  ...["2001::/32", "2002::/16"],
]);
/** Addresses the forwarder gives to the names: outside the sandbox, they lead nowhere. */
const FOR_NAMES = parseNetworks(["198.18.0.0/15"]);

/** Name as DNS and the hosts file write it: no space nor control character reaches the log. */
const NAME = /^[a-z0-9_](?:[a-z0-9_.-]{0,251}[a-z0-9_])?$/u;

type ProfileOf = () => ProfilReseau | Promise<ProfilReseau>;

/** What refuses a destination (`dns`: the resolver did not answer). */
type EgressRefusal =
  | "none"
  | "port"
  | "list"
  | "unknown"
  | "dns"
  | "ipv6"
  | "never"
  | "metadata"
  | "lan"
  | "host"
  | "inside"
  | "machine";
/** Refusal: the rule that decides and its reason, read by the model. */
type Refused<Rule = EgressRefusal> = { readonly ok: false; readonly rule: Rule; readonly reason: string };
/** Verdict on a destination: every judged address (`local`: one of them is not on the internet, as when absent), or the refusal. */
export type EgressVerdict =
  { readonly ok: true; readonly addresses: readonly string[]; readonly local?: boolean } | Refused;
/** What becomes of a connection of the shell: its verdict, or the approval the user did not give. */
export type EgressOutcome = EgressVerdict | Refused<"approval">;
/** `port` is `null` when only the name is asked for; `joined`: addresses of what is already open, judged in place of those of the name. */
export type EgressJudge = (
  host: string,
  port: number | null,
  joined?: readonly string[],
) => Promise<EgressVerdict>;

/** What an address is, seen from this machine; `internet` only when it is known to be: everything else is the local network. */
type Place = Readonly<Record<"own" | "containers" | "metadata" | "internet", boolean>>;

export interface EgressOptions {
  /** IPv6 addresses kept under an open profile without protection. */
  readonly ipv6?: boolean;
  /** Refusal of an address by the way out itself, on top of the profile. */
  readonly policy?: (address: AdresseIp, name: string, place: Place) => string | null;
  readonly resolve?: NameResolver;
  /** Addresses of this machine and networks it is on. */
  readonly machine?: () => Promise<MachineAddresses>;
}

const within = (ip: AdresseIp, ranges: readonly Reseau[]): boolean => ranges.some((r) => dansReseau(ip, r));
const no = (rule: EgressRefusal, reason: string): Refused => ({ ok: false, rule, reason });
const notListed = (name: string): Refused =>
  no("list", `${name} is not in the sandbox's allowed destinations`);

/** Judge of a way out of a sandbox, under the profile given at each call. */
export function egressJudge(profile: ProfileOf, o: EgressOptions = {}): EgressJudge {
  return async (host, port, joined) => {
    const p = await profile();
    if (p.mode !== "bridge" && p.mode !== "allowlist_ip")
      return no(
        "none",
        "the sandbox network is none: only sites served inside the sandbox (localhost) are reachable",
      );
    const listed = p.mode === "allowlist_ip";
    if (listed && port !== null && p.ports.length > 0 && !p.ports.includes(port))
      return no("port", `port ${port} is not one of the sandbox's allowed ports`);
    const name = host.toLowerCase().replace(/\.+$/u, "");
    const literal = bareIp(name);
    const isListed = p.domains.includes(name);
    const ipv6 = o.ipv6 === true && !listed && !p.block_metadata && !p.block_lan && !p.block_host;
    let addresses: AdresseIp[];
    if (literal !== null && within(literal, FOR_NAMES))
      return no("never", `address without a name (${name})`);
    if (literal !== null) addresses = [literal];
    else {
      if (!NAME.test(name)) return no("unknown", "malformed host name");
      const named = !listed || isListed;
      // Outside the listed names, only the resolvers of the profile are asked: a DNS query carries data out.
      if (!named && (p.ips.length === 0 || p.dns.length === 0)) return notListed(name);
      try {
        const found = joined ?? (await (o.resolve ?? resolveName)(name, named ? [] : p.dns, ipv6));
        addresses = found.flatMap((a) => bareIp(a) ?? []);
      } catch (e) {
        warnThrottled("[sandbox] name resolution failed", e);
        return no("dns", `name not resolved, the DNS server does not answer (${name})`);
      }
      if (addresses.length === 0) return no("unknown", `name not found (${name})`);
    }
    if (!ipv6) addresses = addresses.filter((a) => a.version === 4);
    if (addresses.length === 0)
      return no("ipv6", `${name} has IPv6 addresses only, refused by the sandbox network`);
    const machine = await (o.machine ?? hostAddressesRecent)();
    if (machine.addresses.length === 0)
      return no("machine", "the addresses of the machine hosting Elpis are unreadable");
    const networks = parseNetworks(p.ips);
    let local = false;
    for (const ip of addresses) {
      const text = texteIp(ip);
      const { own, containers, near } = onMachine(ip, machine);
      const metadata = within(ip, METADATA);
      const internet = estGlobaleIp(ip) && !metadata && !own && !near;
      local ||= !internet;
      if (!within(ip, DESTINATIONS) || within(ip, NEVER))
        return no("never", `address reserved to the host or its local network (${text})`);
      if (containers && !own) return no("never", `internal network of the machine hosting Elpis (${text})`);
      const policy = o.policy?.(ip, name, { own, containers, metadata, internet }) ?? null;
      if (policy !== null) return no("never", policy);
      // What the profile lists passes under every mode: metadata and this machine by their very address only.
      if (p.ips.includes(text) || ((isListed || within(ip, networks)) && !metadata && !own)) continue;
      if (listed && isListed)
        return no("inside", `${name} leads to ${text}, an address the sandbox network does not list`);
      if (listed) return notListed(name);
      if (metadata && p.block_metadata)
        return no("metadata", `${name} is a cloud metadata address, refused by the sandbox network`);
      if (own && p.block_host)
        return no("host", `${name} is the machine hosting Elpis, refused by the sandbox network`);
      if (!internet && p.block_lan)
        return no("lan", `${name} is on the local network, refused by the sandbox network`);
    }
    return { ok: true, addresses: addresses.map(texteIp), local };
  };
}

/** What the relay of a shell asks: the verdict of `judge`, then whether the user lets an allowed connection open (`approve`); `report` gets each connection asked for, and what is refused, for the audit journal (`port` null: name looked up). What cannot be judged is refused. */
export function egressAsk(
  judge: EgressJudge,
  report: (host: string, port: number | null, verdict: EgressOutcome) => void,
  approve: (host: string, port: number, local: boolean) => Promise<boolean>,
): EgressAsk {
  /** Connections waiting for the user: they hold half the places of a relay at most, a program cannot tell that nobody answers. */
  let waiting = 0;
  const approved = async (host: string, port: number, local: boolean): Promise<boolean> => {
    if (waiting >= relaySettings.maxConnections / 2) return false;
    waiting += 1;
    return approve(host, port, local).finally(() => (waiting -= 1));
  };
  return async (host, port, joined) => {
    const opens = port !== null && joined === undefined;
    const said = await bestEffort("[sandbox] destination not judged, refused", async () => {
      const v: EgressOutcome = await judge(host, port, joined);
      if (!v.ok || !opens || (await approved(host, port, v.local !== false))) return v;
      return { ok: false, rule: "approval", reason: "not approved by the user" } as const;
    });
    // As from a DNS server that is silent: a name then gets no reply.
    if (said === undefined) return { ok: false, rule: "dns" };
    if (opens || !said.ok) report(host, port, said);
    return said;
  };
}
