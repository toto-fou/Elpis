// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/network-access.test.ts — what a network profile lets the sandbox reach, and its one-line summary. */
import { describe, expect, it } from "vitest";

import { accessSummary, networkAccess } from "../../src/features/settings/network-access";
import type { NetworkProfile } from "../../src/features/settings/sandbox";

const profile = (mode: string, extra: Partial<NetworkProfile> = {}): NetworkProfile => ({
  id: "p",
  name: "P",
  mode,
  ...{ description: "", ips: [], domains: [], ports: [], dns: [] },
  ...extra,
});

describe("settings/network-access", () => {
  it("an isolated profile blocks the Internet and keeps every Git repository", () => {
    const a = networkAccess(profile("none"));
    expect(a.kind).toBe("none");
    expect(a.blocked).toEqual(["Internet"]);
    expect(a.git).toBe("tous les dépôts");
    expect(accessSummary(profile("none"))).toBe("Aucun accès à Internet");
  });

  it("an allowlist names its sites, sums up its addresses and names its ports", () => {
    const p = profile("allowlist_ip", {
      domains: ["github.com", "pypi.org"],
      ips: ["10.20.0.0/16", "172.16.4.2", "203.0.113.7"],
      ports: [443, "8443"],
      git_access: "servers",
      git_servers: ["github.com/team"],
    });
    const a = networkAccess(p);
    expect(a.sites).toEqual(["github.com", "pypi.org"]);
    expect(a.addresses).toEqual(["2 adresses du réseau interne", "1 autre adresse"]);
    expect(a.ips).toHaveLength(3);
    expect(a.ports).toEqual(["HTTPS", "port 8443"]);
    expect(a.blocked).toEqual(["tout le reste"]);
    expect(a.git).toBe("github.com/team");
    expect(accessSummary(p)).toBe(
      "2 sites, 2 adresses du réseau interne, 1 autre adresse · HTTPS, port 8443",
    );
  });

  it("an open profile lists what its protections block", () => {
    const p = profile("bridge", { block_lan: true, block_host: true, git_access: "accounts" });
    const a = networkAccess(p);
    expect(a.kind).toBe("all");
    expect(a.blocked).toEqual(["votre réseau local", "le serveur Elpis"]);
    expect(a.git).toBe("les dépôts de vos comptes Git");
    expect(accessSummary(p)).toBe("Tout Internet, sauf votre réseau local et le serveur Elpis");
    expect(accessSummary(profile("bridge"))).toBe("Tout Internet");
  });

  it("an empty allowlist and an empty Git server list say so", () => {
    const p = profile("allowlist_ip", { git_access: "servers", git_servers: [] });
    expect(accessSummary(p)).toBe("Aucune destination");
    expect(networkAccess(p).git).toBe("aucun dépôt");
  });
});
