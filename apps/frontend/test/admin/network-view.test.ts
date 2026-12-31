// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/network-view.test.ts — console › Sandbox › Network: what the sandboxes of an edited profile reach (verdict, ports and text of each destination), "to protect" markers, machine reading missing, saved form of the addresses, box of the sandbox. */
import { describe, expect, it } from "vitest";

import { labelRow, showText } from "../../src/features/admin/network-labels";
import { canonicalIpv4, sourceView, viewDestinations } from "../../src/features/admin/network-view";
import type { ProfileView, ViewContext } from "../../src/features/admin/network-view";

const CTX: ViewContext = {
  sudo: true,
  machine: { addresses: ["192.0.2.10", "198.51.100.7"] },
  state: "loaded",
};
/** Machine whose addresses are in local ranges (private network, Docker bridge). */
const PRIVATE: ViewContext = { ...CTX, machine: { addresses: ["10.0.0.5", "172.17.0.1"] } };
const summary = (p: ProfileView, ctx = CTX): string[] =>
  viewDestinations(p, ctx)
    .map(labelRow)
    .map((l) => `${l.name} | ${l.verdict} | ${l.ports} | ${l.detail}${l.risk ? " | !" : ""}`);
/** Row of a destination, by its name. */
const row = (p: ProfileView, name: string, ctx = CTX): string | undefined =>
  summary(p, ctx).find((l) => l.startsWith(`${name} | `));
const list = (fields: Partial<ProfileView>): ProfileView => ({
  id: "list",
  mode: "allowlist_ip",
  ...fields,
});
const open = (fields: Partial<ProfileView> = {}): ProfileView => ({ id: "open", mode: "bridge", ...fields });
const SANDBOXES = "Autres sandboxes | refus |  | trafic entre sandboxes coupé";

describe("destinations seen from a sandbox", () => {
  it("isolated profile: nothing goes out, only the relays of the host answer", () => {
    expect(summary({ id: "isolated", mode: "none" })).toEqual([
      "Toutes destinations | refus |  | aucune sortie réseau",
      SANDBOXES,
      "Dépôts Git | relais |  | par le relais Git de l'hôte : tous les dépôts",
      "Navigateur | relais |  | par le relais du navigateur : sites de la sandbox (localhost) seulement",
    ]);
  });

  it("list: entries on its ports, domains resolved by the host; a listed network opens a part of the local network", () => {
    const p = list({
      ips: ["10.20.30.40/16", "192.0.2.77/32", "10.20.0.0/16"],
      domains: ["API.example.com.", "api.example.com"],
      ports: [443, 80],
      _portsMode: "list",
      git_access: "servers",
      git_servers: ["git.example.lan", "github.com/acme"],
    });
    expect(summary(p)).toEqual([
      "10.20.0.0/16 | ok | TCP 443, 80 | réseau autorisé",
      "192.0.2.77 | ok | TCP 443, 80 | adresse autorisée",
      "api.example.com | ok | TCP 443, 80 | résolu par l'hôte à chaque connexion",
      "Autres noms | refus |  | seuls les domaines listés sont résolus",
      "Reste d'internet | refus |  | tout ce qui n'est pas listé",
      "Métadonnées du cloud | refus |  | hors liste",
      "Réseau local | partiel | TCP 443, 80 | dans la liste : 10.20.0.0/16 ; le reste hors liste | !",
      "Machine hôte | refus |  | hors liste",
      SANDBOXES,
      "Dépôts Git | relais |  | par le relais Git de l'hôte : git.example.lan, github.com/acme",
      "Navigateur | relais |  | par le relais du navigateur : mêmes destinations que la liste",
    ]);
  });

  it('list: resolvers asked by the host for the other names, only if an address is listed; "All" despite a port list left in memory', () => {
    const p = list({
      ips: ["203.0.113.10"],
      dns: ["198.51.100.53", "198.51.100.54"],
      ports: [22],
      _portsMode: "all",
      git_access: "accounts",
    });
    expect(row(p, "203.0.113.10")).toBe("203.0.113.10 | ok | tous | adresse autorisée");
    expect(row(p, "Autres noms")).toBe(
      "Autres noms | relais |  | demandés par l'hôte à 198.51.100.53, 198.51.100.54, joints si leur adresse est listée",
    );
    expect(row(list({ domains: ["api.example.com"], dns: ["198.51.100.53"] }), "Autres noms")).toBe(
      "Autres noms | refus |  | seuls les domaines listés sont résolus",
    );
    expect(row(p, "Dépôts Git")).toBe(
      "Dépôts Git | relais |  | par le relais Git de l'hôte : dépôts des comptes Git de chaque utilisateur",
    );
  });

  it("list: what it opens of each sensitive category, with the marker; requested ports none of which is valid close it", () => {
    expect(row(list({ ips: ["10.0.0.0/8"] }), "Réseau local")).toBe(
      "Réseau local | partiel | tous | dans la liste : 10.0.0.0/8 ; le reste hors liste | !",
    );
    const machine = CTX.machine?.addresses[0] ?? "";
    expect(row(list({ ips: [`${machine}/24`], ports: [22] }), "Machine hôte")).toBe(
      "Machine hôte | refus |  | hors liste",
    );
    expect(row(list({ ips: [machine], ports: [22] }), "Machine hôte")).toContain(
      `| TCP 22 | dans la liste : ${machine}`,
    );
    expect(row(list({ ips: ["169.254.169.254"] }), "Métadonnées du cloud")).toBe(
      "Métadonnées du cloud | partiel | tous | dans la liste : 169.254.169.254 ; le reste hors liste | !",
    );
    expect(summary(list({ ips: ["10.0.0.0/8"], domains: ["a.example"], ports: ["x"] })).slice(0, 2)).toEqual([
      "Autres noms | refus |  | seuls les domaines listés sont résolus",
      "Reste d'internet | refus |  | tout ce qui n'est pas listé",
    ]);
  });

  it("list open to 0.0.0.0/0: the machine and the metadata stay out, their exact address opens them", () => {
    const p = list({ ips: ["0.0.0.0/0"], ports: [443] });
    expect(summary(p).filter((l) => l.includes("0.0.0.0/0"))).toEqual([
      "0.0.0.0/0 | ok | TCP 443 | réseau autorisé",
      "Reste d'internet | ok | TCP 443 | dans la liste : 0.0.0.0/0",
      "Réseau local | partiel | TCP 443 | dans la liste : 0.0.0.0/0 ; le reste hors liste | !",
    ]);
    for (const name of ["Métadonnées du cloud", "Machine hôte"])
      expect(row(p, name)).toBe(`${name} | refus |  | hors liste`);
  });

  it("list: an entry no sandbox ever reaches is said refused", () => {
    expect(summary(list({ ips: ["127.0.0.1", "224.0.0.0/24", "0.0.0.0/1"] })).slice(0, 3)).toEqual([
      "127.0.0.1 | refus |  | jamais joignable depuis une sandbox",
      "224.0.0.0/24 | refus |  | jamais joignable depuis une sandbox",
      "0.0.0.0/1 | ok | tous | réseau autorisé",
    ]);
  });

  it("open profile without protection: everything is reached, each sensitive access is to protect; Git without a listed server: refused", () => {
    expect(summary(open({ git_access: "servers", git_servers: [] }))).toEqual([
      "Internet | ok | tous | destinations publiques",
      "Métadonnées du cloud | ok | tous | joignables : jetons de la machine exposés | !",
      "Réseau local | ok | tous | joignable | !",
      "Machine hôte | ok | tous | ports de l'hôte joignables | !",
      SANDBOXES,
      "Dépôts Git | refus |  | par le relais Git de l'hôte : aucun serveur listé, tout refusé",
      "Navigateur | relais |  | par le relais du navigateur : internet et réseau local (liste du navigateur)",
    ]);
  });

  it('open profile, "Local network" alone: metadata and machine refused too, whatever its addresses', () => {
    const p = open({ block_lan: true });
    expect(summary(p).slice(0, 4)).toEqual([
      "Internet | ok | tous | destinations publiques",
      "Métadonnées du cloud | refus |  | refus par Réseau local",
      "Réseau local | refus |  | refus par Réseau local",
      "Machine hôte | refus |  | refus par Réseau local",
    ]);
    expect(row(p, "Machine hôte", { ...CTX, machine: null })).toBe(
      "Machine hôte | refus |  | refus par Réseau local",
    );
  });

  it("open profile with protections: each one refuses its category, and what it holds of the local network", () => {
    const p = open({ block_metadata: true, block_host: true });
    expect(summary(p, PRIVATE).slice(1, 4)).toEqual([
      "Métadonnées du cloud | refus |  | refus par Métadonnées du cloud",
      "Réseau local | partiel | tous | tout sauf 100.100.100.200, 169.254.0.0/16 (refus par Métadonnées du cloud), 10.0.0.5, 172.17.0.1 (refus par Machine hôte) | !",
      "Machine hôte | refus |  | refus par Machine hôte",
    ]);
    expect(summary(p).at(-1)).toBe(
      "Navigateur | relais |  | par le relais du navigateur : protections du profil appliquées, sans IPv6",
    );
    expect(
      summary(open({ block_metadata: true, block_lan: true, block_host: true }))
        .slice(1, 4)
        .every((l) => l.includes(" | refus | ")),
    ).toBe(true);
  });

  it('machine reading missing: said, unless the "host" protection refuses it whole', () => {
    const missing: ViewContext = { ...CTX, machine: null };
    expect(row(open(), "Machine hôte", { ...missing, state: "pending" })).toBe(
      "Machine hôte | ok | tous | ports de l'hôte joignables (adresses de la machine en cours de lecture) | !",
    );
    for (const ctx of [
      missing,
      { ...missing, state: "failed" as const },
      { ...CTX, machine: { addresses: [] } },
    ])
      expect(row(list({ ips: ["10.0.0.0/8"] }), "Machine hôte", ctx)).toBe(
        "Machine hôte | refus |  | hors liste (relevé de la machine indisponible)",
      );
    expect(row(open({ block_host: true }), "Machine hôte", missing)).toBe(
      "Machine hôte | refus |  | refus par Machine hôte",
    );
  });
});

describe("saved form, box of the sandbox", () => {
  it.each([
    ["10.0.0.5", "10.0.0.5"],
    ["10.0.0.5/32", "10.0.0.5"],
    ["10.0.0.7/24", "10.0.0.0/24"],
    ["203.0.113.200/25", "203.0.113.128/25"],
    ["0.0.0.0/0", "0.0.0.0/0"],
    ["255.255.255.255/31", "255.255.255.254/31"],
    [" 192.0.2.1/08 ", "192.0.0.0/8"],
  ])("%j → %j", (input, expected) => {
    expect(canonicalIpv4(input)).toBe(expected);
  });

  it.each(["10.0.0.256", "010.0.0.1", "10.0.0.0/33", "10.0.0.0/", "fe80::1", "a/b/c", "10.0.0.0/8/9"])(
    "%j: unreadable",
    (input) => {
      expect(canonicalIpv4(input)).toBeNull();
    },
  );

  it("sudo as the console allows it, whatever the profile; way out through the host, or none", () => {
    const texts = (p: ProfileView, sudo: boolean): string[] => {
      const v = sourceView(p, { ...CTX, sudo });
      return [showText(v.sudo), showText(v.network)];
    };
    expect(texts({ id: "i", mode: "none" }, true)).toEqual(["sudo permis", "aucune sortie réseau"]);
    expect(texts(list({ ips: ["203.0.113.10"] }), true)).toEqual(["sudo permis", "sortie TCP par l'hôte"]);
    expect(texts(open({ block_lan: true }), false)).toEqual([
      "sans sudo · lecture seule",
      "sortie TCP par l'hôte",
    ]);
  });
});
