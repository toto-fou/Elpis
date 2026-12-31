// SPDX-License-Identifier: MIT
/** apps/core/test/git/guard.test.ts — SSRF guard of git calls: loopback and link-local refused even for a registered host, LAN allowed if registered or in `critical_only`, one resolution kept, unresolved host refused. */
import { adresseIpOuNul, parseNetwork } from "@elpis/common";
import type { AdresseIp, Reseau } from "@elpis/common";
import { describe, expect, it } from "vitest";

import { gitGuard, gitGuardSettings } from "../../src/git/guard";
import { criticalAddress } from "@elpis/security";

const resolver =
  (addresses: string[], calls: string[] = []) =>
  (h: string) => {
    calls.push(h);
    return Promise.resolve(addresses);
  };

describe("gitGuard", () => {
  it("host registered as a literal IP: loopback, link-local, unspecified and wrapped IPv4 refused; LAN allowed", async () => {
    const cases: [string, string, string | null][] = [
      ["http://127.0.0.1:3000/x", "127.0.0.1:3000", "blocked_ip (127.0.0.1)"],
      ["http://127.8.9.10/x", "127.8.9.10", "blocked_ip (127.8.9.10)"],
      ["http://[::1]:3000/x", "[::1]:3000", "blocked_ip (::1)"],
      ["http://169.254.169.254/x", "169.254.169.254", "blocked_ip (169.254.169.254)"],
      ["http://[fe80::1]/x", "[fe80::1]", "blocked_ip (fe80::1)"],
      ["http://[::ffff:127.0.0.1]/x", "[::ffff:127.0.0.1]", "blocked_ip (::ffff:127.0.0.1)"],
      ["http://0.0.0.0/x", "0.0.0.0", "blocked_ip (0.0.0.0)"],
      ["http://10.0.0.5/x", "10.0.0.5", null],
      ["http://192.168.0.10:3000/x", "192.168.0.10:3000", null],
      ["http://[fd00::5]/x", "[fd00::5]", null],
      ["http://[fd00::5]:3000/x", "[fd00::5]:3000", null],
    ];
    for (const [url, host, reason] of cases)
      expect((await gitGuard(url, { allowSchemes: ["https"], allowHosts: [host] })).reason, url).toBe(reason);
  });

  it("host registered by name: resolved once, addresses kept, loopback or link-local refused", async () => {
    const calls: string[] = [];
    const ok = await gitGuard("http://gitea.lan:3000/api", {
      allowSchemes: ["https"],
      allowHosts: ["gitea.lan:3000"],
      resolve: resolver(["10.0.0.7"], calls),
    });
    expect(ok).toEqual({ reason: null, addresses: ["10.0.0.7"] });
    expect(calls).toEqual(["gitea.lan"]);
    const refusal = await gitGuard("http://gitea.lan/api", {
      allowSchemes: ["https"],
      allowHosts: ["gitea.lan"],
      resolve: resolver(["10.0.0.7", "127.0.0.1"]),
    });
    expect(refusal).toEqual({ reason: "resolves_to_blocked (127.0.0.1)", addresses: null });
  });

  it("host that does not resolve (registered or not), or with no readable address: unresolvable_host, as check_remote_url", async () => {
    const failure = (): Promise<string[]> =>
      Promise.reject(Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" }));
    for (const [hosts, resolve] of [
      [["git.exemple.org"], failure],
      [[], failure],
      [["git.exemple.org"], resolver([])],
      [[], resolver([])],
      [["git.exemple.org"], resolver(["pas-une-ip"])],
      [["git.exemple.org"], () => Promise.reject(new TypeError("nom illisible"))],
    ] as const)
      expect(
        await gitGuard("https://git.exemple.org/api", {
          allowSchemes: ["https"],
          allowHosts: hosts,
          resolve,
        }),
        JSON.stringify(hosts),
      ).toEqual({ reason: "unresolvable_host", addresses: null });
    for (const hosts of [["git.exemple.org"], []])
      expect(
        await gitGuard("https://git.exemple.org/api", {
          allowSchemes: ["https"],
          allowHosts: hosts,
          resolve: resolver(["pas-une-ip", "93.184.216.34", "93.184.216.34", "93.184.216.35"]),
        }),
      ).toEqual({ reason: null, addresses: ["93.184.216.34", "93.184.216.35"] });
  });

  it("unregistered host: the rules of git/ssrf.py, the guard's resolution is the one kept", async () => {
    const calls: string[] = [];
    expect(
      await gitGuard("https://api.example/x", {
        allowSchemes: ["https"],
        allowHosts: [],
        resolve: resolver(["93.184.216.34"], calls),
      }),
    ).toEqual({ reason: null, addresses: ["93.184.216.34"] });
    expect(calls).toEqual(["api.example"]);
    expect(
      (
        await gitGuard("https://api.example/x", {
          allowSchemes: ["https"],
          allowHosts: [],
          resolve: resolver(["10.0.0.1"]),
        })
      ).reason,
    ).toBe("resolves_to_blocked (10.0.0.1)");
    expect((await gitGuard("http://api.example/x", { allowSchemes: ["https"], allowHosts: [] })).reason).toBe(
      "scheme_not_allowed (http)",
    );
  });

  it("`critical_only` (a connector's api_base): unregistered LAN allowed, loopback and link-local always refused", async () => {
    const lan = { allowSchemes: ["https", "http"], allowHosts: [], resolve: resolver(["10.0.0.5"]) };
    expect((await gitGuard("http://forge.lan.example/api/v1", lan)).reason).toBe(
      "resolves_to_blocked (10.0.0.5)",
    );
    expect(await gitGuard("http://forge.lan.example/api/v1", { ...lan, criticalOnly: true })).toEqual({
      reason: null,
      addresses: ["10.0.0.5"],
    });
    expect(
      (
        await gitGuard("http://forge.lan.example/api/v1", {
          ...lan,
          criticalOnly: true,
          resolve: resolver(["169.254.169.254"]),
        })
      ).reason,
    ).toBe("resolves_to_blocked (169.254.169.254)");
    expect((await gitGuard("http://127.0.0.1:3000/api/v1", { ...lan, criticalOnly: true })).reason).toBe(
      "blocked_ip (127.0.0.1)",
    );
  });

  it("the machine's container networks (the sandboxes) refused even for a registered host, wrapped IPv4 included; the machine's own addresses allowed", async () => {
    const previous = gitGuardSettings.machine;
    gitGuardSettings.machine = async () => ({
      addresses: [adresseIpOuNul("10.20.0.5") as AdresseIp],
      containerNetworks: [parseNetwork("172.18.0.0/16") as Reseau],
      networks: [],
    });
    try {
      const guard = (url: string, host: string, addresses: string[] = []) =>
        gitGuard(url, {
          allowSchemes: ["https"],
          allowHosts: [host],
          criticalOnly: true,
          resolve: resolver(addresses),
        });
      expect((await guard("http://172.18.0.3:3000/api/v1", "172.18.0.3:3000")).reason).toBe(
        "blocked_ip (172.18.0.3)",
      );
      expect((await guard("http://[::ffff:172.18.0.3]/api/v1", "[::ffff:172.18.0.3]")).reason).toMatch(
        /^blocked_ip /,
      );
      expect((await guard("http://forge.lan/api/v1", "forge.lan", ["172.18.0.9"])).reason).toBe(
        "resolves_to_blocked (172.18.0.9)",
      );
      expect((await guard("http://10.20.0.5:3000/api/v1", "10.20.0.5:3000")).reason).toBeNull();
    } finally {
      gitGuardSettings.machine = previous;
    }
  });

  it("critical addresses", () => {
    const critical = (t: string): boolean => {
      const ip = adresseIpOuNul(t);
      if (ip === null) throw new Error(t);
      return criticalAddress(ip);
    };
    for (const t of [
      "127.0.0.1",
      "::1",
      "169.254.1.1",
      "fe80::2",
      "0.0.0.0",
      "::",
      "224.0.0.1",
      "::ffff:169.254.1.1",
    ])
      expect(critical(t), t).toBe(true);
    for (const t of ["10.1.2.3", "172.16.0.1", "192.168.0.1", "fd12::1", "8.8.8.8", "::ffff:10.0.0.1"])
      expect(critical(t), t).toBe(false);
  });
});

describe("gitGuard: resolution failure", () => {
  it("a registered host whose resolution fails is refused as unresolved, without raising the error", async () => {
    const verdict = await gitGuard("http://gitea.lan:3000/api", {
      allowSchemes: ["https"],
      allowHosts: ["gitea.lan:3000"],
      resolve: () => Promise.reject(Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" })),
    });
    expect(verdict).toEqual({ reason: "unresolvable_host", addresses: null });
  });
});
