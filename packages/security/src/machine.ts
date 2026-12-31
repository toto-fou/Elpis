// SPDX-License-Identifier: MIT
/** packages/security/src/machine.ts — addresses of the machine of Elpis, networks it is on and those of its container interfaces (Docker bridges…), read without Docker: interfaces of the system, then /proc (an interface without carrier is only there). */
import { readdir, readFile } from "node:fs/promises";
import { networkInterfaces } from "node:os";

import { bareIp, bestEffort, dansReseau, ipv4Mappee, isAbsent, parseNetwork, texteIp } from "@elpis/common";
import type { AdresseIp, Reseau } from "@elpis/common";

/** Interfaces of containers and virtual machines: their networks are internal to the machine. */
const CONTAINER_INTERFACES = /^(docker|br-|veth|virbr|cni|flannel|podman|lxc|lxd|incus|vnet|kube)/u;

export interface MachineAddresses {
  readonly addresses: readonly AdresseIp[];
  readonly containerNetworks: readonly Reseau[];
  /** Networks this machine is on, those of its containers aside. */
  readonly networks: readonly Reseau[];
}

/** `undefined` for what does not exist; any other failure is thrown, a machine half read would pass for another one. */
const unlessAbsent = (e: unknown): undefined => {
  if (!isAbsent(e)) throw e;
};
const read = async (file: string): Promise<string> =>
  (await readFile(file, "utf-8").catch(unlessAbsent)) ?? "";
const list = (folder: string): Promise<string[] | undefined> => readdir(folder).catch(unlessAbsent);

/** Bridges under a name of their own: containers or virtual machines are on them, unless a port leads out of the machine (network card, bond, VLAN). */
async function innerBridges(): Promise<Set<string>> {
  const inner = new Set<string>();
  for (const name of (await list("/sys/class/net")) ?? []) {
    const ports = CONTAINER_INTERFACES.test(name) ? undefined : await list(`/sys/class/net/${name}/brif`);
    if (ports === undefined) continue;
    const details = await Promise.all(ports.map((port) => list(`/sys/class/net/${port}`)));
    if (!details.flat().some((f) => f === "device" || f?.startsWith("lower_"))) inner.add(name);
  }
  return inner;
}

/** IPv4 of a hexadecimal field of /proc/net/route (byte order of the machine, little-endian). */
function ipv4OfRoute(hex: string): string {
  const n = Number.parseInt(hex, 16);
  return [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, n >>> 24].join(".");
}

/** Addresses of the machine as they are now; os.networkInterfaces() leaves out an interface without carrier (Docker bridge without a container), /proc does not. */
export async function hostAddresses(): Promise<MachineAddresses> {
  const addresses: AdresseIp[] = [];
  const containerNetworks: Reseau[] = [];
  const networks: Reseau[] = [];
  const routes = (await read("/proc/net/route"))
    .split("\n")
    .slice(1)
    .map((l) => l.trim().split(/\s+/u));
  // A bridge that carries the default route (`br-lan`) leads to the local network, not to containers.
  const outward = new Set(
    routes.flatMap(([name = "", target, , , , , , mask]) =>
      target === "00000000" && mask === "00000000" ? [name] : [],
    ),
  );
  const inner = await innerBridges();
  const ofContainers = (name: string): boolean =>
    (CONTAINER_INTERFACES.test(name) || inner.has(name)) && !outward.has(name);
  const add = (text: string, name: string, prefix: string | null): void => {
    const ip = bareIp(text);
    if (ip === null) return;
    addresses.push(ip);
    const network = prefix ? parseNetwork(`${texteIp(ip)}/${prefix}`) : null;
    if (network !== null) (ofContainers(name) ? containerNetworks : networks).push(network);
  };
  for (const [name, list] of Object.entries(networkInterfaces()))
    for (const a of list ?? []) add(a.address, name, a.cidr?.split("/")[1] ?? null);
  for (const line of (await read("/proc/net/if_inet6")).split("\n")) {
    const [hex, , prefix, , , name] = line.trim().split(/\s+/u);
    if (hex?.length === 32 && prefix && name)
      add(hex.match(/.{4}/gu)?.join(":") ?? "", name, String(Number.parseInt(prefix, 16)));
  }
  let last = "";
  for (const line of (await read("/proc/net/fib_trie")).split("\n")) {
    const leaf = /^\s*\|-- (\S+)$/u.exec(line);
    if (leaf) last = leaf[1] ?? "";
    else if (/^\s*\/32 host LOCAL$/u.test(line) && last) add(last, "", null);
  }
  for (const [name, target, gateway, , , , , mask] of routes) {
    if (!name || !target || !mask || mask === "00000000" || gateway !== "00000000") continue;
    if (!ofContainers(name)) continue;
    const network = parseNetwork(`${ipv4OfRoute(target)}/${ipv4OfRoute(mask)}`);
    if (network !== null) containerNetworks.push(network);
  }
  return { addresses, containerNetworks, networks };
}

let recent: { at: number; machine: Promise<MachineAddresses> } | null = null;
const UNREAD: MachineAddresses = { addresses: [], containerNetworks: [], networks: [] };

/** Addresses of the machine kept `ttlMs`: they are asked for at each connection of a sandbox; none when a part of them does not read. */
export function hostAddressesRecent(ttlMs = 5000): Promise<MachineAddresses> {
  const at = performance.now();
  if (recent !== null && at - recent.at < ttlMs) return recent.machine;
  recent = { at, machine: bestEffort("machine: addresses not read", hostAddresses).then((m) => m ?? UNREAD) };
  return recent.machine;
}

/** What the address is to the machine (an encapsulated IPv4 is judged by its IPv4): one of its own, one of a network of its containers, one of a network it is on; any address may be of its containers when the machine did not read. */
export function onMachine(raw: AdresseIp, machine: MachineAddresses) {
  const ip = ipv4Mappee(raw) ?? raw;
  const unread = machine.addresses.length === 0;
  return {
    own: machine.addresses.some((a) => a.version === ip.version && a.valeur === ip.valeur),
    containers: unread || machine.containerNetworks.some((r) => dansReseau(ip, r)),
    near: machine.networks.some((r) => dansReseau(ip, r)),
  };
}
