// SPDX-License-Identifier: MIT
/** packages/security/test/machine.test.ts — addresses of the machine and networks of its container interfaces, from a made-up /proc and made-up interfaces. */
import { adresseIpOuNul, texteIp } from "@elpis/common";
import type { AdresseIp, Reseau } from "@elpis/common";
import { afterEach, describe, expect, it, vi } from "vitest";

import { hostAddresses, hostAddressesRecent, onMachine } from "../src/machine";

const fake = vi.hoisted(() => ({
  files: {} as Record<string, string | Error>,
  folders: {} as Record<string, string[]>,
  interfaces: {} as Record<string, { address: string; cidr: string | null }[]>,
}));

vi.mock("node:fs/promises", () => {
  const found = <T>(entry: T | Error | undefined): T => {
    if (entry === undefined) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
    if (entry instanceof Error) throw entry;
    return entry;
  };
  return {
    readFile: async (file: string): Promise<string> => found(fake.files[file]),
    readdir: async (folder: string): Promise<string[]> => found(fake.folders[folder]),
  };
});
vi.mock("node:os", () => ({ networkInterfaces: () => fake.interfaces }));

const FIB_TRIE = [
  "Main:",
  "  +-- 0.0.0.0/0 3 0 5",
  "     |-- 0.0.0.0",
  "        /0 universe UNICAST",
  "     +-- 192.0.2.0/24 2 0 2",
  "        |-- 192.0.2.0",
  "           /32 link BROADCAST",
  "           /24 link UNICAST",
  "        |-- 192.0.2.7",
  "           /32 host LOCAL",
  "        |-- 192.0.2.255",
  "           /32 link BROADCAST",
  "  +-- 127.0.0.0/8 2 0 2",
  "     |-- 127.0.0.1",
  "        /32 host LOCAL",
].join("\n");
/** /proc/net/route: default route by `eth0`, a Docker bridge without a container, a bridge of virtual machines. */
const ROUTES = [
  "Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\t\tMTU\tWindow\tIRTT",
  "eth0\t00000000\t010200C0\t0003\t0\t0\t0\t00000000\t0\t0\t0",
  "docker0\t000011AC\t00000000\t0001\t0\t0\t0\t0000FFFF\t0\t0\t0",
  "virbr0\t007AA8C0\t00000000\t0001\t0\t0\t0\t00FFFFFF\t0\t0\t0",
].join("\n");

const network = (r: Reseau): string => `${texteIp({ version: r.version, valeur: r.adresse, zone: null })}`;
const ip = (text: string): AdresseIp => adresseIpOuNul(text) as AdresseIp;

afterEach(() => {
  fake.files = {};
  fake.folders = {};
  fake.interfaces = {};
});

describe("hostAddresses", () => {
  it("addresses of the interfaces and of /proc together, never those of broadcast", async () => {
    fake.interfaces = { eth0: [{ address: "203.0.113.9", cidr: "203.0.113.9/24" }] };
    fake.files["/proc/net/fib_trie"] = FIB_TRIE;
    fake.files["/proc/net/if_inet6"] = "20010db8000000000000000000000007 02 40 00 80     eth0\n";
    const { addresses, containerNetworks, networks } = await hostAddresses();
    expect(addresses.map(texteIp).sort()).toEqual(["127.0.0.1", "192.0.2.7", "2001:db8::7", "203.0.113.9"]);
    expect(containerNetworks).toEqual([]);
    expect(networks.map(network)).toEqual(["203.0.113.0", "2001:db8::"]);
  });

  it("networks of the container interfaces, those without carrier included", async () => {
    fake.files["/proc/net/route"] = ROUTES;
    fake.interfaces = { "br-1a2b": [{ address: "172.18.0.1", cidr: "172.18.0.1/16" }] };
    const machine = await hostAddresses();
    expect(machine.containerNetworks.map(network).sort()).toEqual([
      "172.17.0.0",
      "172.18.0.0",
      "192.168.122.0",
    ]);
    expect(onMachine(ip("172.18.0.1"), machine)).toEqual({ own: true, containers: true, near: false });
    expect(onMachine(ip("::ffff:172.17.0.9"), machine)).toEqual({
      own: false,
      containers: true,
      near: false,
    });
    expect(onMachine(ip("192.0.2.1"), machine)).toEqual({ own: false, containers: false, near: false });
  });

  it("a bridge that carries the default route leads to the local network, not to containers", async () => {
    fake.interfaces = { "br-lan": [{ address: "192.168.1.10", cidr: "192.168.1.10/24" }] };
    fake.files["/proc/net/route"] = [
      ROUTES.split("\n")[0],
      "br-lan\t00000000\t0101A8C0\t0003\t0\t0\t0\t00000000\t0\t0\t0",
      "br-lan\t0001A8C0\t00000000\t0001\t0\t0\t0\t00FFFFFF\t0\t0\t0",
    ].join("\n");
    const machine = await hostAddresses();
    expect(machine.containerNetworks).toEqual([]);
    expect(onMachine(ip("192.168.1.10"), machine)).toEqual({ own: true, containers: false, near: true });
    expect(onMachine(ip("192.168.1.77"), machine)).toEqual({ own: false, containers: false, near: true });
  });

  it("a bridge under a name of its own holds containers, unless one of its ports leads out of the machine", async () => {
    const net = "/sys/class/net";
    fake.folders = {
      [net]: ["appnet0", "bond0", "empty0", "eth0", "eth1", "lan1", "lan2", "veth1"],
      [`${net}/appnet0/brif`]: ["veth1"],
      [`${net}/empty0/brif`]: [],
      [`${net}/lan1/brif`]: ["veth1", "eth1"],
      [`${net}/lan2/brif`]: ["bond0"],
      [`${net}/veth1`]: ["address", "master"],
      [`${net}/eth1`]: ["address", "device", "master"],
      [`${net}/bond0`]: ["address", "bonding", "lower_eth2", "master"],
    };
    const on = (address: string): { address: string; cidr: string }[] => [{ address, cidr: `${address}/24` }];
    fake.interfaces = {
      appnet0: on("172.30.0.1"),
      empty0: on("172.31.0.1"),
      eth0: on("203.0.113.9"),
      lan1: on("10.1.0.1"),
      lan2: on("10.2.0.1"),
    };
    const { containerNetworks } = await hostAddresses();
    expect(containerNetworks.map(network).sort()).toEqual(["172.30.0.0", "172.31.0.0"]);
  });

  it("nothing readable: empty, without an error", async () => {
    expect(await hostAddresses()).toEqual({ addresses: [], containerNetworks: [], networks: [] });
  });
});

describe("hostAddressesRecent", () => {
  it("a file that does not read: nothing is known of the machine, any address may be of its containers", async () => {
    fake.interfaces = { eth0: [{ address: "203.0.113.9", cidr: "203.0.113.9/24" }] };
    fake.files["/proc/net/fib_trie"] = Object.assign(new Error("EACCES"), { code: "EACCES" });
    const machine = await hostAddressesRecent(0);
    expect(machine).toEqual({ addresses: [], containerNetworks: [], networks: [] });
    expect(onMachine(ip("203.0.113.9"), machine)).toEqual({ own: false, containers: true, near: false });
  });

  it("same reading within the delay, read again past it", async () => {
    const a = hostAddressesRecent(60_000);
    expect(hostAddressesRecent(60_000)).toBe(a);
    const b = hostAddressesRecent(0);
    expect(b).not.toBe(a);
    await Promise.all([a, b]);
  });
});
