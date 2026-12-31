// SPDX-License-Identifier: MIT
/** apps/core/test/admin/etat-executeurs.test.ts — console › Sandbox : protections d'un profil ouvert et règle Git (vue, enregistrement). */
import { DEFAUTS_REGLAGES_JOBS } from "@elpis/contracts";
import { executorsSection } from "@elpis/sandbox/test";
import { describe, expect, it } from "vitest";

import { profilsAssainis, vueExecuteurs } from "../../src/admin/executeurs";

type Dict = Record<string, unknown>;

describe("vue des profils : protections rendues booléennes", () => {
  const vue = (profils: unknown[]): Dict[] =>
    (
      vueExecuteurs(executorsSection({ network_profiles: profils }), DEFAUTS_REGLAGES_JOBS)["config"] as {
        network_profiles: Dict[];
      }
    ).network_profiles;

  it("valeurs lues en booléens comme la sandbox les lit, champs absents à leur défaut", () => {
    const [p, q, r, d] = vue([
      { id: "a", mode: "bridge", block_metadata: "oui", block_lan: 0, block_host: true },
      { id: "b", mode: "bridge" },
      { id: "c", mode: "bridge", block_lan: [], block_host: null, block_metadata: false },
      { id: "d", mode: "bridge", block_lan: "false", block_host: " ", block_metadata: "no" },
    ]) as [Dict, Dict, Dict, Dict];
    expect([p["block_metadata"], p["block_lan"], p["block_host"]]).toEqual([true, false, true]);
    expect([q["block_metadata"], q["block_lan"], q["block_host"]]).toEqual([true, true, true]);
    expect([r["block_metadata"], r["block_lan"], r["block_host"]]).toEqual([false, true, true]);
    expect([d["block_metadata"], d["block_lan"], d["block_host"]]).toEqual([false, false, true]);
  });

  it("entrée qui n'est pas un objet ou vide : un profil de valeurs par défaut (sans id)", () => {
    expect(vue(["x", 5, null, ["y"]]).map((p) => p["id"])).toEqual(["", "", "", ""]);
  });
});

describe("enregistrement des profils : protections d'un profil ouvert", () => {
  const assainis = (profils: Dict[]): Dict[] => profilsAssainis({ network_profiles: profils }, []);

  it("profil ouvert : trois booléens, cochés par défaut", () => {
    const [a, b] = assainis([
      { id: "a", name: "A", mode: "bridge" },
      { id: "b", name: "B", mode: "bridge", block_metadata: true, block_lan: "x", block_host: 0 },
    ]) as [Dict, Dict];
    expect([a["block_metadata"], a["block_lan"], a["block_host"]]).toEqual([true, true, true]);
    expect([b["block_metadata"], b["block_lan"], b["block_host"]]).toEqual([true, true, false]);
  });

  it("autres modes : aucune protection enregistrée", () => {
    for (const p of assainis([
      { id: "a", name: "A", mode: "none", block_lan: true },
      { id: "b", name: "B", mode: "allowlist_ip", ips: ["192.0.2.1"], block_host: true },
    ])) {
      expect("block_metadata" in p || "block_lan" in p || "block_host" in p).toBe(false);
    }
  });

  it("profil « isolated » forcé en « none » : sans protection", () => {
    const [p] = assainis([{ id: "isolated", name: "I", mode: "bridge", block_host: true }]) as [Dict];
    expect([p["mode"], "block_host" in p]).toEqual(["none", false]);
  });
});

describe("règle Git d'un profil : vue et enregistrement de la console", () => {
  const assainis = (profils: Dict[]): Dict[] => profilsAssainis({ network_profiles: profils }, []);
  const regle = (p: Dict): unknown => [p["git_access"], p["git_servers"]];
  const vue = (profils: unknown[]): Dict[] =>
    (
      vueExecuteurs(executorsSection({ network_profiles: profils }), DEFAUTS_REGLAGES_JOBS)["config"] as {
        network_profiles: Dict[];
      }
    ).network_profiles;

  it("absente ou null : aucun dépôt, serveurs vides, quel que soit le mode", () => {
    const profils = assainis([
      { id: "a", name: "A", mode: "none" },
      { id: "b", name: "B", mode: "bridge", git_access: null, git_servers: null },
      { id: "c", name: "C", mode: "allowlist_ip", ips: ["192.0.2.1"] },
    ]);
    expect(profils.map(regle)).toEqual([
      ["servers", []],
      ["servers", []],
      ["servers", []],
    ]);
  });

  it("serveurs choisis : mis en forme (chemin avec sa casse), sans doublon, dans l'ordre ; effacés quand la règle n'est pas « servers »", () => {
    const servers = [
      "GitHub.com/Acme",
      "https://git.lan:3000/",
      "https://github.com/Acme.git",
      "github.com/acme",
      " forge.lan/o/r.git ",
    ];
    expect(
      regle(
        assainis([
          { id: "a", name: "A", mode: "bridge", git_access: "servers", git_servers: servers },
        ])[0] as Dict,
      ),
    ).toEqual(["servers", ["github.com/Acme", "git.lan:3000", "github.com/acme", "forge.lan/o/r"]]);
    for (const acces of ["all", "accounts"])
      expect(
        regle(
          assainis([
            { id: "a", name: "A", mode: "bridge", git_access: acces, git_servers: servers },
          ])[0] as Dict,
        ),
      ).toEqual([acces, []]);
  });

  it("règle inconnue : 400, avec le profil nommé", () => {
    for (const git_access of ["tous", "", "ALL", 5, true, false, [], {}])
      expect(
        () => assainis([{ id: "a", name: "A", mode: "bridge", git_access }]),
        JSON.stringify(git_access),
      ).toThrow('Profile "a": invalid git_access (all, servers or accounts)');
  });

  it("git_servers qui n'est pas une liste : 400 ; illisible : 400 avec la valeur ; plus de 32 : 400", () => {
    for (const git_servers of ["git.lan", 5, true, { a: 1 }])
      expect(
        () => assainis([{ id: "a", name: "A", mode: "none", git_servers }]),
        JSON.stringify(git_servers),
      ).toThrow('Profile "a": git_servers must be a list');
    for (const mauvais of ["user@git.lan", "git.lan:70000", "git.lan/..", "ssh://git@x/y", "a b"])
      expect(
        () =>
          assainis([
            { id: "a", name: "A", mode: "none", git_access: "servers", git_servers: ["git.lan", mauvais] },
          ]),
        mauvais,
      ).toThrow(`Profile "a": invalid Git server "${mauvais}" (host[:port] or host/organization)`);
    const n = (k: number): string[] => Array.from({ length: k }, (_, i) => `h${i}.example`);
    expect(
      (
        assainis([{ id: "a", name: "A", mode: "none", git_access: "servers", git_servers: n(32) }])[0] as Dict
      )["git_servers"],
    ).toHaveLength(32);
    expect(() =>
      assainis([{ id: "a", name: "A", mode: "none", git_access: "servers", git_servers: n(33) }]),
    ).toThrow('Profile "a": too many Git servers (max 32)');
    expect(
      (
        assainis([
          {
            id: "a",
            name: "A",
            mode: "none",
            git_access: "servers",
            git_servers: [...n(32), "H0.example", "https://h1.example/"],
          },
        ])[0] as Dict
      )["git_servers"],
    ).toHaveLength(32);
  });

  it("même un profil non filtré (aucune sortie réseau) enregistre sa règle Git", () => {
    expect(
      regle(assainis([{ id: "x", name: "X", mode: "none", git_access: "accounts" }])[0] as Dict),
    ).toEqual(["accounts", []]);
  });

  it("vue : règle relue comme à la lecture de config.json, clés absentes à leur défaut", () => {
    const [a, b, c, d, e] = vue([
      { id: "a", mode: "bridge" },
      { id: "b", mode: "bridge", git_access: "servers", git_servers: ["GitHub.com/Acme", "a b"] },
      { id: "c", mode: "bridge", git_access: "tous" },
      { id: "d", mode: "bridge", git_access: null, git_servers: "x" },
      { id: "e", mode: "bridge", git_servers: ["Forge.lan"] },
    ]) as [Dict, Dict, Dict, Dict, Dict];
    expect(regle(a)).toEqual(["servers", []]);
    expect(regle(b)).toEqual(["servers", ["github.com/Acme"]]);
    expect(regle(c)).toEqual(["servers", []]);
    expect(regle(d)).toEqual(["servers", []]);
    expect(regle(e)).toEqual(["servers", ["forge.lan"]]);
  });
});
