// SPDX-License-Identifier: MIT
/** packages/browser/test/url.test.ts — policy of the browser on top of the network profile of a sandbox: reserved addresses, machine of Elpis and networks of its containers, allowlist of the local network read live; protections of an open profile; reasons read by the model, which never name the profile. */
import { adresseIpOuNul, parseNetwork } from "@elpis/common";
import type { AdresseIp, Reseau } from "@elpis/common";
import { parseConfigFile } from "@elpis/config";
import type { parseConfigFile as ParseConfigFile } from "@elpis/config";
import type { ProfilReseau } from "@elpis/sandbox/shared";
import { networkProfile, resolverOf } from "@elpis/sandbox/test";
import type { MachineAddresses } from "@elpis/security";
import { describe, expect, it, vi } from "vitest";

import { browserJudge } from "../src/url";

const live = vi.hoisted(() => ({ value: [] as unknown, unreadable: false }));
vi.mock("@elpis/config", async (original) => {
  const real = await original<{ parseConfigFile: typeof ParseConfigFile }>();
  return {
    ...real,
    configFile: () => {
      if (live.unreadable) throw new Error("config unreadable");
      return real.parseConfigFile({ browser: { url_allowlist: live.value } }).file;
    },
  };
});

const machineAt = (
  addresses: string[],
  containers: string[] = [],
  near: string[] = [],
): (() => Promise<MachineAddresses>) => {
  const read = (networks: string[]): Reseau[] => networks.flatMap((n) => parseNetwork(n) ?? []);
  const machine = {
    addresses: addresses.map((a) => adresseIpOuNul(a)).filter((a): a is AdresseIp => a !== null),
    containerNetworks: read(containers),
    networks: read(near),
  };
  return async () => machine;
};
const ZONE = {
  "example.org": ["93.184.216.34"],
  "elsewhere.example": ["93.184.216.40"],
  "lan.example": ["10.0.0.7"],
  "intranet.lan": ["10.0.0.8"],
  "trap.example": ["93.184.216.34", "127.0.0.1"],
  "meta.example": ["169.254.169.254"],
  "azure.example": ["168.63.129.16"],
  "alibaba.example": ["100.100.100.200"],
  "private.example": ["10.1.2.3"],
  "shared.example": ["100.64.0.9"],
  "docs.example": ["192.0.2.50"],
  "both.example": ["93.184.216.34", "2620:fe::50"],
  "six.example": ["2620:fe::51"],
  "mixed.example": ["93.184.216.34", "10.1.2.3"],
};

describe("policy of the browser (open profile)", () => {
  const machine = machineAt(["192.168.50.5", "2620:fe::5"], ["172.17.0.0/16"], ["8.8.4.0/24"]);
  const reason = async (name: string, allowlist: unknown = []): Promise<string | null> => {
    const list = parseConfigFile({ browser: { url_allowlist: allowlist } }).file.browser.url_allowlist;
    const v = await browserJudge(() => networkProfile(), {
      allowlist: list,
      machine,
      resolve: resolverOf(ZONE),
    })(name, 443);
    return v.ok ? null : v.reason;
  };

  it("loopback, cloud metadata, unspecified, multicast and reserved addresses are refused", async () => {
    const metadata = ["169.254.169.254", "100.100.100.200", "168.63.129.16", "fd00:ec2::254"];
    for (const ip of ["127.0.0.1", "::1", "0.0.0.0", "224.0.0.1", "240.0.0.1", "fe80::1", ...metadata])
      expect(await reason(ip), ip).toMatch(/^address reserved to the host or its local network \(/u);
    expect(await reason("trap.example")).toBe(
      "address reserved to the host or its local network (127.0.0.1)",
    );
    expect(await reason("missing.example")).toBe("name not found (missing.example)");
  });

  it("the machine of Elpis and the networks of its containers are refused", async () => {
    expect(await reason("192.168.50.5")).toBe("address of the machine hosting Elpis (192.168.50.5)");
    expect(await reason("2620:fe::5")).toBe("address of the machine hosting Elpis (2620:fe::5)");
    expect(await reason("172.17.0.3")).toBe("internal network of the machine hosting Elpis (172.17.0.3)");
  });

  it("the local network is open without an allowlist, else by exact name, suffix or network only", async () => {
    expect(await reason("lan.example")).toBeNull();
    expect(await reason("example.org", ["intranet.lan"])).toBeNull();
    expect(await reason("lan.example", ["intranet.lan"])).toBe(
      "local network host not in the allowlist (lan.example)",
    );
    expect(await reason("intranet.lan", ["intranet.lan"])).toBeNull();
    expect(await reason("intranet.lan", "*.lan")).toBeNull();
    expect(await reason("lan.example", "10.0.0.0/24, other.lan")).toBeNull();
    expect(await reason("10.0.0.9", ["10.0.0.9"])).toBeNull();
    // A neighbour of the machine of Elpis is on the local network, whatever its address.
    expect(await reason("8.8.4.4", ["intranet.lan"])).toContain("local network host");
    expect(await reason("8.8.8.8", ["intranet.lan"])).toBeNull();
  });

  it("browser.url_allowlist is read at each verdict; unreadable, only public hosts pass", async () => {
    const judge = browserJudge(() => networkProfile(), { machine, resolve: resolverOf(ZONE) });
    const reason = "local network host not in the allowlist (lan.example)";
    const refused = { ok: false, rule: "never", reason };
    try {
      expect(await judge("lan.example", 443)).toMatchObject({ ok: true, addresses: ["10.0.0.7"] });
      live.value = "intranet.lan";
      expect(await judge("lan.example", 443)).toEqual(refused);
      expect(await judge("intranet.lan", 443)).toMatchObject({ ok: true });
      live.unreadable = true;
      expect(await judge("lan.example", 443)).toEqual(refused);
      expect(await judge("example.org", 443)).toMatchObject({ ok: true });
    } finally {
      Object.assign(live, { value: [], unreadable: false });
    }
  });
});

describe("network profile of the account", () => {
  const options = { allowlist: [], machine: machineAt(["192.0.2.5"]), resolve: resolverOf(ZONE) };
  const judged = (p: Partial<ProfilReseau>, name: string) =>
    browserJudge(() => networkProfile(p), options)(name, 443);

  it("IPv6 is joined, except under a protection", async () => {
    const both = ["93.184.216.34", "2620:fe::50"];
    expect(await judged({}, "both.example")).toMatchObject({ ok: true, addresses: both });
    expect(await judged({ block_lan: true }, "both.example")).toMatchObject({
      ok: true,
      addresses: [both[0]],
    });
  });

  it("the machine of Elpis is refused with or without its protection", async () => {
    for (const p of [{}, { block_host: true }])
      expect(await judged(p, "192.0.2.5")).toEqual({
        ok: false,
        rule: "never",
        reason: "address of the machine hosting Elpis (192.0.2.5)",
      });
  });

  it("allowlist: a name it does not hold is asked to its own DNS servers only, as for the commands", async () => {
    const p: Partial<ProfilReseau> = { mode: "allowlist_ip", ips: ["10.0.0.0/8"] };
    expect((await judged(p, "private.example")).ok).toBe(false);
    expect((await judged({ ...p, dns: ["10.0.0.53"] }, "private.example")).ok).toBe(true);
    expect((await judged({ ...p, dns: ["10.0.0.53"] }, "example.org")).ok).toBe(false);
  });
});

describe("reasons read by the model", () => {
  const options = { allowlist: [], machine: machineAt(["192.0.2.5"]), resolve: resolverOf(ZONE) };

  it("none names the profile", async () => {
    const profiles: Partial<ProfilReseau>[] = [
      { mode: "none" },
      { mode: "allowlist_ip", domains: ["example.org"], ports: [443] },
      { mode: "allowlist_ip", ips: ["10.0.0.0/8"] },
      {},
      { block_metadata: true, block_lan: true, block_host: true },
    ];
    const targets: [string, number][] = [
      ...Object.keys(ZONE).map((name): [string, number] => [name, 443]),
      ["example.org", 80],
      ["missing.example", 443],
      ["192.0.2.5", 443],
      ["127.0.0.1", 443],
    ];
    const reasons = new Set<string>();
    for (const p of profiles)
      for (const [name, port] of targets) {
        const named = networkProfile({ id: "profile_2", name: "profile_2", ...p });
        const v = await browserJudge(() => named, options)(name, port);
        if (!v.ok) reasons.add(v.reason);
      }
    expect(reasons.size).toBeGreaterThanOrEqual(10);
    for (const r of reasons) expect(r).not.toMatch(/profile/u);
  });
});
