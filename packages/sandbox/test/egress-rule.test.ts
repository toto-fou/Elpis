// SPDX-License-Identifier: MIT
/** packages/sandbox/test/egress-rule.test.ts — what each network profile lets out: port, name, every address of the name, what an address is seen from this machine and what no rule foresees, refused; names asked to a DNS server or not. */
import { bareIp, parseNetwork } from "@elpis/common";
import type { AdresseIp, Reseau } from "@elpis/common";
import type { MachineAddresses } from "@elpis/security";
import { beforeEach, describe, expect, it } from "vitest";

import { egressJudge } from "../src/egress-rule";
import type { EgressOptions } from "../src/egress-rule";
import type { ProfilReseau } from "../src/profils";
import { networkProfile } from "./index";

const ip = (t: string): AdresseIp => bareIp(t) as AdresseIp;
const MACHINE: MachineAddresses = {
  addresses: ["127.0.0.1", "192.168.1.10", "172.17.0.1", "2620:fe::7"].map(ip),
  containerNetworks: [parseNetwork("172.17.0.0/16") as Reseau],
  networks: [parseNetwork("192.168.1.0/24") as Reseau],
};
const ZONE: Record<string, string[]> = {
  "public.example": ["9.9.9.9", "9.9.9.10"],
  "lan.example": ["10.1.2.3"],
  "host.example": ["192.168.1.10"],
  "loop.example": ["127.0.0.1"],
  "meta.example": ["169.254.169.254"],
  "mixed.example": ["9.9.9.9", "10.1.2.3"],
  "six.example": ["2620:fe::9"],
  "both.example": ["2620:fe::9", "9.9.9.9"],
};

/** Names asked, with the servers they were asked to. */
const asked: string[] = [];
const options: EgressOptions = {
  machine: async () => MACHINE,
  resolve: async (name, servers, ipv6) => {
    asked.push(servers.length > 0 ? `${name}@${servers.join(",")}` : name);
    return (ZONE[name] ?? []).filter((a) => ipv6 || !a.includes(":"));
  },
};
beforeEach(() => void (asked.length = 0));

/** Profile that lists its destinations. */
const profile = (p: Partial<ProfilReseau>): ProfilReseau => networkProfile({ mode: "allowlist_ip", ...p });
const open = (p: Partial<ProfilReseau> = {}): ProfilReseau => networkProfile(p);
const OPEN = open();

/** Addresses joined, or the reason of the refusal. */
async function out(
  p: ProfilReseau,
  host: string,
  port: number | null = 443,
  o: EgressOptions = {},
): Promise<unknown> {
  const v = await egressJudge(() => p, { ...options, ...o })(host, port);
  return v.ok ? v.addresses : v.reason;
}

describe("under every profile", () => {
  it("no network: nothing, not even a name", async () => {
    for (const host of ["public.example", "9.9.9.9", "127.0.0.1"])
      expect(await out(profile({ mode: "none" }), host)).toContain("the sandbox network is none");
    expect(asked).toEqual([]);
  });

  it("a mode that is not known is no network", async () => {
    expect(await out(profile({ mode: "other" as never }), "9.9.9.9")).toContain("network is none");
  });

  it.each([
    ...["127.0.0.1", "127.9.9.9", "0.0.0.0", "0.1.2.3"],
    ...["192.88.99.1", "224.0.0.1", "240.0.0.1", "255.255.255.255"],
  ])("%s is never joined, even listed", async (address) => {
    const reason = `address reserved to the host or its local network (${address})`;
    expect(await out(OPEN, address)).toBe(reason);
    expect(await out(profile({ ips: ["0.0.0.0/0"] }), address)).toBe(reason);
  });

  it("the containers of the machine are never joined, its own address on their bridge is", async () => {
    expect(await out(OPEN, "172.17.0.5")).toBe("internal network of the machine hosting Elpis (172.17.0.5)");
    expect(await out(profile({ ips: ["172.16.0.0/12"] }), "172.17.0.5")).toContain("internal network");
    expect(await out(OPEN, "172.17.0.1")).toEqual(["172.17.0.1"]);
  });

  it("machine unreadable: refused, the host could not be told apart", async () => {
    const machine = async (): Promise<MachineAddresses> => ({ ...MACHINE, addresses: [] });
    expect(await out(OPEN, "9.9.9.9", 443, { machine })).toContain("unreadable");
  });

  it.each(["a b", "a\nC 10.0.0.1 22", "", "-x", "é.example", "a/b", "x".repeat(254)])(
    "malformed name %j: refused without a query",
    async (host) => {
      expect(await out(OPEN, host)).toBe("malformed host name");
      expect(asked).toEqual([]);
    },
  );

  it("IPv4 written as IPv6 is judged as IPv4", async () => {
    expect(await out(open({ block_metadata: true }), "::ffff:169.254.169.254")).not.toEqual(
      expect.any(Array),
    );
    expect(await out(OPEN, "::ffff:127.0.0.1", 443, { ipv6: true })).toContain("reserved to the host");
  });
});

describe("open profile", () => {
  it("joins every address of a name, whatever the port; case and final dot do not count", async () => {
    expect(await out(OPEN, "Public.Example.", 8443)).toEqual(["9.9.9.9", "9.9.9.10"]);
    expect(await out(OPEN, "10.1.2.3", 22)).toEqual(["10.1.2.3"]);
    expect(await out(OPEN, "host.example")).toEqual(["192.168.1.10"]);
    expect(asked).toEqual(["public.example", "host.example"]);
  });

  it("unknown name, silent DNS server: told apart", async () => {
    expect(await egressJudge(() => OPEN, options)("nowhere.example", null)).toEqual({
      ok: false,
      rule: "unknown",
      reason: "name not found (nowhere.example)",
    });
    const silent = { ...options, resolve: () => Promise.reject(new Error("timeout")) };
    expect(await egressJudge(() => OPEN, silent)("public.example", null)).toMatchObject({
      ok: false,
      rule: "dns",
    });
  });

  it.each([
    [{ block_metadata: true }, "169.254.169.254", "cloud metadata"],
    [{ block_metadata: true }, "100.100.100.200", "cloud metadata"],
    [{ block_metadata: true }, "168.63.129.16", "cloud metadata"],
    [{ block_lan: true }, "10.1.2.3", "local network"],
    [{ block_lan: true }, "100.64.0.1", "local network"],
    [{ block_lan: true }, "169.254.169.254", "local network"],
    [{ block_host: true }, "192.168.1.10", "machine hosting Elpis"],
    [{ block_host: true }, "172.17.0.1", "machine hosting Elpis"],
  ])("protection %j refuses %s, by its address as by a name", async (block, address, reason) => {
    const p = open(block);
    expect(await out(p, address)).toContain(reason);
    expect(await out(p, "alias.example", 443, { resolve: async () => [address] })).toContain(reason);
    expect(await out(p, "9.9.9.9")).toEqual(["9.9.9.9"]);
  });

  it("one refused address refuses the whole name", async () => {
    expect(await out(open({ block_lan: true }), "mixed.example")).toContain("local network");
  });

  it("what it lists passes before the protections, on every port; a listed name still opens neither metadata nor this machine", async () => {
    const p = open({
      block_metadata: true,
      block_lan: true,
      block_host: true,
      ips: ["10.1.2.0/24"],
      domains: ["alias.example", "meta.example", "host.example"],
      ports: [443],
    });
    expect(await out(p, "10.1.2.3", 22)).toEqual(["10.1.2.3"]);
    expect(await out(p, "lan.example")).toEqual(["10.1.2.3"]);
    expect(await out(p, "10.9.9.9")).toContain("local network");
    expect(await out(p, "alias.example", 443, { resolve: async () => ["10.9.9.9"] })).toEqual(["10.9.9.9"]);
    expect(await out(p, "other.example", 443, { resolve: async () => ["10.9.9.9"] })).toContain(
      "local network",
    );
    expect(await out(p, "meta.example")).toContain("cloud metadata");
    expect(await out(p, "host.example")).toContain("machine hosting Elpis");
    expect(await out({ ...p, block_host: false }, "host.example")).toContain("local network");
    expect(await out(p, "9.9.9.9")).toEqual(["9.9.9.9"]);
  });

  it("IPv6 only where the way out has it and no protection is ticked", async () => {
    expect(await out(OPEN, "six.example")).toBe("name not found (six.example)");
    expect(await out(OPEN, "2620:fe::9")).toContain("IPv6 addresses only");
    expect(await out(OPEN, "both.example", 443, { ipv6: true })).toEqual(["2620:fe::9", "9.9.9.9"]);
    expect(await out(open({ block_lan: true }), "both.example", 443, { ipv6: true })).toEqual(["9.9.9.9"]);
  });
});

describe("place of an address: internet only when it is known to be", () => {
  /** Nothing but the internet. */
  const GUARDED = open({ block_metadata: true, block_lan: true, block_host: true });
  const machine = async (): Promise<MachineAddresses> => ({
    addresses: ["127.0.0.1", "8.8.4.4"].map(ip),
    containerNetworks: [],
    networks: [parseNetwork("8.8.4.0/24") as Reseau],
  });

  it("a neighbour of this machine is on its local network, whatever its address", async () => {
    expect(await out(GUARDED, "8.8.4.5", 443, { machine })).toContain("is on the local network");
    expect(await out(GUARDED, "8.8.8.8", 443, { machine })).toEqual(["8.8.8.8"]);
    expect(await out(GUARDED, "8.8.4.4", 443, { machine })).toContain("is the machine hosting Elpis");
  });

  it.each(["192.0.2.1", "198.51.100.1", "203.0.113.1", "192.0.0.1", "100.64.0.1"])(
    "%s, which the internet does not carry, is on the local network",
    async (address) => {
      expect(await out(GUARDED, address)).toContain("is on the local network");
      expect(await out(OPEN, address)).toEqual([address]);
    },
  );

  it.each([
    ["loopback", "::1"],
    ["unspecified", "::"],
    ["link-local", "fe80::1"],
    ["former site-local", "fec0::1"],
    ["multicast", "ff02::1"],
    ["IPv4 carried by NAT64", "64:ff9b::7f00:1"],
    ["IPv4 carried by 6to4", "2002:7f00:1::1"],
    ["Teredo", "2001:0:1::1"],
    ["not attributed", "4000::1"],
  ])("IPv6 %s (%s): never, without any protection either", async (_what, address) => {
    expect(await out(OPEN, address, 443, { ipv6: true })).toContain("reserved to the host");
    const resolve = async (): Promise<string[]> => ["9.9.9.9", address];
    expect(await out(OPEN, "alias.example", 443, { ipv6: true, resolve })).toContain("reserved to the host");
  });

  it("this machine and the metadata of the clouds: by their very address, a wide network does not open them", async () => {
    for (const p of [profile({}), GUARDED])
      for (const [address, wide] of [
        ["192.168.1.10", "192.168.1.0/24"],
        ["169.254.169.254", "169.254.0.0/16"],
        ["100.100.100.200", "0.0.0.0/0"],
      ] as const) {
        expect(await out({ ...p, ips: [wide] }, address), address).not.toEqual(expect.any(Array));
        expect(await out({ ...p, ips: [wide, address] }, address), address).toEqual([address]);
        expect(
          await out({ ...p, ips: [address], domains: ["alias.example"] }, "alias.example", 443, {
            resolve: async () => [address],
          }),
        ).toEqual([address]);
      }
  });

  it("already open: judged on the address joined, no name asked", async () => {
    const judge = egressJudge(() => GUARDED, options);
    expect(await judge("public.example", 443, ["9.9.9.9"])).toEqual({
      local: false,
      ok: true,
      addresses: ["9.9.9.9"],
    });
    expect(await judge("public.example", 443, ["10.1.2.3"])).toMatchObject({ rule: "lan" });
    expect(await judge("public.example", 443, [""])).toMatchObject({ rule: "unknown" });
    expect(asked).toEqual([]);
  });
});

it("a refusal names the rule that decides", async () => {
  const LIST = profile({ ips: ["10.0.0.0/8"], domains: ["meta.example"], ports: [443] });
  const cases: [ProfilReseau, string, number, string][] = [
    [profile({ mode: "none" }), "9.9.9.9", 443, "none"],
    [LIST, "10.0.0.1", 22, "port"],
    [LIST, "9.9.9.9", 443, "list"],
    [LIST, "meta.example", 443, "inside"],
    [OPEN, "a b", 443, "unknown"],
    [OPEN, "2620:fe::9", 443, "ipv6"],
    [OPEN, "127.0.0.1", 443, "never"],
    [open({ block_metadata: true }), "169.254.169.254", 80, "metadata"],
    [open({ block_lan: true }), "10.1.2.3", 80, "lan"],
    [open({ block_host: true }), "192.168.1.10", 80, "host"],
  ];
  for (const [p, host, port, rule] of cases)
    expect([host, await egressJudge(() => p, options)(host, port)]).toMatchObject([host, { rule }]);
  const machine = async (): Promise<MachineAddresses> => ({ ...MACHINE, addresses: [] });
  expect(await egressJudge(() => OPEN, { ...options, machine })("9.9.9.9", 443)).toMatchObject({
    rule: "machine",
  });
});

describe("allowlist", () => {
  const LIST = profile({ ips: ["10.0.0.0/8"], domains: ["public.example", "meta.example", "host.example"] });

  it("joins its addresses and its names, nothing else", async () => {
    expect(await out(LIST, "10.1.2.3")).toEqual(["10.1.2.3"]);
    expect(await out(LIST, "public.example")).toEqual(["9.9.9.9", "9.9.9.10"]);
    expect(await out(LIST, "9.9.9.9")).toContain("not in the sandbox's allowed destinations");
    expect(await out(LIST, "sub.public.example")).toContain("not in the sandbox's allowed destinations");
  });

  it("a listed name opens neither metadata nor this machine unless their address is listed", async () => {
    expect(await out(LIST, "meta.example")).toContain("does not list");
    expect(await out(LIST, "host.example")).toContain("does not list");
  });

  it("holds to its ports, for its names as for its addresses; a name alone is looked up", async () => {
    const p = profile({ ...LIST, ports: [443] });
    expect(await out(p, "10.1.2.3", 22)).toBe("port 22 is not one of the sandbox's allowed ports");
    expect(await out(p, "public.example", 80)).toContain("port 80");
    expect(await out(p, "public.example", 443)).toEqual(["9.9.9.9", "9.9.9.10"]);
    expect(await out(p, "public.example", null)).toEqual(["9.9.9.9", "9.9.9.10"]);
  });

  it("asks no DNS server for a name it does not list, unless it names resolvers and addresses", async () => {
    await out(LIST, "c2VjcmV0.example");
    await out(profile({ domains: ["public.example"], dns: ["9.9.9.9"] }), "c2VjcmV0.example");
    expect(asked).toEqual([]);
    const p = profile({ ...LIST, dns: ["10.0.0.53"] });
    expect(await out(p, "lan.example")).toEqual(["10.1.2.3"]);
    expect(await out(p, "loop.example")).toContain("reserved to the host");
    expect(asked).toEqual(["lan.example@10.0.0.53", "loop.example@10.0.0.53"]);
  });

  it("a listed name is asked to the DNS of this machine, never to the resolvers of the profile", async () => {
    await out(profile({ ...LIST, dns: ["10.0.0.53"] }), "public.example");
    expect(asked).toEqual(["public.example"]);
  });

  it("empty: nothing", async () => {
    expect(await out(profile({}), "9.9.9.9")).toContain("not in the sandbox's allowed destinations");
    expect(await out(profile({}), "public.example")).toContain("not in the sandbox's allowed destinations");
  });
});
