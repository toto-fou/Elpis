// SPDX-License-Identifier: MIT
/** packages/sandbox/src/egress-names.ts — addresses of the names a sandbox asks for: hosts file of this machine, else its DNS servers or those of the profile, kept a few seconds. */
import { readFile } from "node:fs/promises";

import { bareIp, bestEffort, estBoucleIp, isErrno, setBounded } from "@elpis/common";

import { queryDns } from "./dns-query";

/** Tests tune them: time a name is kept (ms), names kept, DNS servers asked in place of those of this machine. */
export const nameSettings = { keptMs: 5_000, max: 2000, servers: [] as readonly string[] };

/** Resolver of names: `servers` empty for those of this machine, `ipv6` to ask for these addresses too; none when the name has none, throws when no server knows. */
export type NameResolver = (name: string, servers: readonly string[], ipv6: boolean) => Promise<string[]>;

/** Lines of a system file as words, comments left out; none when it is missing. */
async function words(file: string): Promise<string[][]> {
  const text = await bestEffort(
    "[sandbox] names of this machine unreadable",
    () => readFile(file, "utf8"),
    (e) => isErrno(e, "ENOENT"),
  );
  return (text ?? "").split("\n").map((l) => l.replace(/#.*/u, "").trim().split(/\s+/u));
}

/** Addresses of the name in the hosts file; a loopback one (`127.0.1.1 <this machine>` on Debian) only means the machine to itself, `localhost` apart: the DNS servers know the others. */
async function fromHosts(name: string): Promise<string[]> {
  const lines = await words("/etc/hosts");
  return lines.flatMap(([text = "", ...names]) => {
    const ip = names.some((n) => n.toLowerCase() === name) ? bareIp(text) : null;
    return ip === null || (estBoucleIp(ip) && name !== "localhost") ? [] : [text];
  });
}

async function fromDns(name: string, servers: readonly string[], ipv6: boolean): Promise<string[]> {
  const asked = [queryDns(name, "A", servers), ...(ipv6 ? [queryDns(name, "AAAA", servers)] : [])];
  const replies = await Promise.allSettled(asked);
  const found = replies.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
  const failure = replies.find((r) => r.status === "rejected");
  if (found.length === 0 && failure !== undefined) throw failure.reason;
  return found;
}

const cache = new Map<string, { expires: number; addresses: Promise<string[]> }>();

async function resolve(name: string, servers: readonly string[], ipv6: boolean): Promise<string[]> {
  if (servers.length > 0) return fromDns(name, servers, ipv6);
  const known = await fromHosts(name);
  if (known.length > 0) return known;
  // Read here: Node leaves out a server written with its interface (`fe80::1%eth0`). None written: this machine.
  const lines = await words("/etc/resolv.conf");
  const written = lines.flatMap(([key, server]) => (key === "nameserver" && server ? [server] : []));
  const machine = [nameSettings.servers, written, ["127.0.0.1"]].find((l) => l.length > 0) ?? [];
  // A short name is tried first under the search domains of this machine.
  const search = name.includes(".") ? [] : (lines.findLast(([key]) => key === "search")?.slice(1) ?? []);
  for (const form of [...search.map((domain) => `${name}.${domain}`), name]) {
    const found = await fromDns(form, machine, ipv6);
    if (found.length > 0) return found;
  }
  return [];
}

/** Addresses of a name, one query at a time per name: a page or an install opens dozens of connections to the same hosts. */
export const resolveName: NameResolver = (name, servers, ipv6) => {
  const key = `${name} ${ipv6 ? 6 : 4} ${servers.join(" ")}`;
  const now = performance.now();
  const known = cache.get(key);
  if (known !== undefined && now < known.expires) return known.addresses;
  const addresses = resolve(name, servers, ipv6);
  setBounded(cache, key, { expires: now + nameSettings.keptMs, addresses }, nameSettings.max);
  return addresses;
};
