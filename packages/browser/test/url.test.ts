// SPDX-License-Identifier: MIT
/** packages/browser/test/url.test.ts — politique du navigateur jugée par le relais d'un bac au profil ouvert : adresses réservées, machine d'Elpis et ses réseaux de conteneurs, liste blanche du réseau local relue à chaud, interfaces de l'hôte ; motifs vus par le modèle sans le profil, celui-ci au journal seul. */
import { existsSync, readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";

import { adresseIpOuNul, parseNetwork } from "@elpis/common";
import type { AdresseIp, Reseau } from "@elpis/common";
import { parseConfigFile } from "@elpis/config";
import { describe, expect, it, vi } from "vitest";

import { hostAddresses, jugeRelaisBac } from "../src/url";
import type { HoteNavigateur, ProfilRelais } from "../src/url";
import type { parseConfigFile as parseConfigFileReel } from "@elpis/config";

const vive = vi.hoisted(() => ({ valeur: [] as unknown, panne: false }));
vi.mock("@elpis/config", async (original) => {
  const real = await original<{ parseConfigFile: typeof parseConfigFileReel }>();
  return {
    ...real,
    configFile: () => {
      if (vive.panne) throw new Error("config unreadable");
      return real.parseConfigFile({ browser: { url_allowlist: vive.valeur } }).file;
    },
  };
});

const hote: HoteNavigateur = {
  adresses: ["192.168.50.5", "2001:db8::5"]
    .map((a) => adresseIpOuNul(a))
    .filter((a): a is AdresseIp => a !== null),
  reseaux: ["172.17.0.0/16"].map((r) => parseNetwork(r)).filter((r): r is Reseau => r !== null),
};
const TABLE: Record<string, string[]> = {
  "example.org": ["93.184.216.34"],
  "lan.example": ["10.0.0.7"],
  "intranet.lan": ["10.0.0.8"],
  "piege.example": ["93.184.216.34", "127.0.0.1"],
};
const resoudre = async (nom: string): Promise<string[]> => {
  const adresses = TABLE[nom];
  if (adresses === undefined) throw new Error(`getaddrinfo ENOTFOUND ${nom}`);
  return adresses;
};
const ouvert = (): ProfilRelais => ({
  id: "web",
  mode: "bridge",
  ips: [],
  domains: [],
  ports: [],
});
const motif = async (nom: string, allowlist: unknown = []): Promise<string | null> => {
  const lue = parseConfigFile({ browser: { url_allowlist: allowlist } }).file.browser.url_allowlist;
  const v = await jugeRelaisBac(ouvert, { allowlist: lue, hote, resoudre })(nom, 443);
  return v.ok ? null : v.motif;
};

describe("politique du navigateur (relais d'un bac au profil ouvert)", () => {
  it("boucle locale, lien-local, non spécifiée, multidiffusion et réservées : refusées, en anglais", async () => {
    for (const ip of ["127.0.0.1", "::1", "169.254.169.254", "0.0.0.0", "224.0.0.1", "240.0.0.1", "fe80::1"])
      expect(await motif(ip), ip).toMatch(/^address reserved to the host or its local network \(/u);
    expect(await motif("piege.example")).toBe(
      "address reserved to the host or its local network (127.0.0.1)",
    );
    expect(await motif("introuvable.example")).toBe("name not found (introuvable.example)");
  });

  it("adresses de la machine d'Elpis et réseaux de ses conteneurs : refusés", async () => {
    expect(await motif("192.168.50.5")).toBe("address of the machine hosting Elpis (192.168.50.5)");
    expect(await motif("2001:db8::5")).toBe("address of the machine hosting Elpis (2001:db8::5)");
    expect(await motif("172.17.0.3")).toBe("internal network of the machine hosting Elpis (172.17.0.3)");
  });

  it("réseau local permis sans liste blanche ; avec elle, par nom exact, suffixe ou réseau seulement", async () => {
    expect(await motif("lan.example")).toBeNull();
    expect(await motif("example.org", ["intranet.lan"])).toBeNull();
    expect(await motif("lan.example", ["intranet.lan"])).toBe(
      "local network host not in the allowlist (lan.example)",
    );
    expect(await motif("intranet.lan", ["intranet.lan"])).toBeNull();
    expect(await motif("intranet.lan", "*.lan")).toBeNull();
    expect(await motif("lan.example", "10.0.0.0/24, autre.lan")).toBeNull();
    expect(await motif("10.0.0.9", ["10.0.0.9"])).toBeNull();
  });

  it("sans liste passée : browser.url_allowlist relue à chaque verdict", async () => {
    const juge = (): ReturnType<typeof jugeRelaisBac> => jugeRelaisBac(ouvert, { hote, resoudre });
    vive.valeur = [];
    expect(await juge()("lan.example", 443)).toMatchObject({ ok: true, adresse: "10.0.0.7" });
    vive.valeur = "intranet.lan";
    expect(await juge()("lan.example", 443)).toEqual({
      ok: false,
      motif: "local network host not in the allowlist (lan.example)",
    });
    expect(await juge()("intranet.lan", 443)).toMatchObject({ ok: true });
    vive.valeur = [];
  });
});

describe("liste blanche illisible", () => {
  it("local networks are refused (as with a list that matches nothing); public hosts still pass", async () => {
    const juge = (): ReturnType<typeof jugeRelaisBac> => jugeRelaisBac(ouvert, { hote, resoudre });
    vive.panne = true;
    try {
      expect(await juge()("lan.example", 443)).toEqual({
        ok: false,
        motif: "local network host not in the allowlist (lan.example)",
      });
      expect(await juge()("example.org", 443)).toMatchObject({ ok: true });
    } finally {
      vive.panne = false;
    }
  });
});

describe("profil ouvert protégé (cases « Refuser » du profil)", () => {
  const TABLE_P: Record<string, string[]> = {
    ...TABLE,
    "meta.example": ["169.254.169.254"],
    "azure.example": ["168.63.129.16"],
    "alibaba.example": ["100.100.100.200"],
    "prive.example": ["10.1.2.3"],
    "partage.example": ["100.64.0.9"],
    "docs.example": ["192.0.2.50"],
    "double.example": ["93.184.216.34", "2001:db8::50"],
    "v6seul.example": ["2001:db8::51"],
    "mixte-prive.example": ["93.184.216.34", "10.1.2.3"],
  };
  const resoudreP = async (nom: string): Promise<string[]> => {
    const a = TABLE_P[nom];
    if (a === undefined) throw new Error(`getaddrinfo ENOTFOUND ${nom}`);
    return a;
  };
  const hoteP: HoteNavigateur = { adresses: [adresseIpOuNul("192.0.2.5") as AdresseIp], reseaux: [] };
  const profil =
    (extra: Record<string, unknown> = {}) =>
    (): never =>
      ({ id: "web", mode: "bridge", ips: [], domains: [], ports: [], ...extra }) as never;
  const verdict = async (extra: Record<string, unknown>, nom: string): Promise<string | null> => {
    const v = await jugeRelaisBac(profil(extra), { allowlist: [], hote: hoteP, resoudre: resoudreP })(
      nom,
      443,
    );
    return v.ok ? null : v.motif;
  };
  const METADONNEES = "is a cloud metadata address, refused by the sandbox network";
  const LOCAL = "is on the local network, refused by the sandbox network";

  it("sans protection cochée : rien de plus refusé que pour un profil sans case (métadonnées de lien local déjà réservées)", async () => {
    for (const extra of [{}, { block_metadata: false, block_lan: false, block_host: false }])
      for (const nom of [
        "prive.example",
        "partage.example",
        "azure.example",
        "alibaba.example",
        "docs.example",
      ])
        expect(await verdict(extra, nom), nom).toBeNull();
    expect(await verdict({}, "meta.example")).toBe(
      "address reserved to the host or its local network (169.254.169.254)",
    );
  });

  it("métadonnées : adresses des principaux clouds refusées, nommées sans valeur de secret", async () => {
    for (const nom of ["azure.example", "alibaba.example", "168.63.129.16", "100.100.100.200"])
      expect(await verdict({ block_metadata: true }, nom), nom).toBe(`${nom} ${METADONNEES}`);
    expect(await verdict({ block_metadata: true }, "prive.example")).toBeNull();
    expect(await verdict({ block_metadata: true }, "example.org")).toBeNull();
  });

  it("réseau local : privées, partagées et réservées refusées, une adresse publique ou de documentation permise", async () => {
    for (const nom of [
      "prive.example",
      "partage.example",
      "10.0.0.1",
      "172.16.5.5",
      "192.168.200.1",
      "100.64.0.1",
    ])
      expect(await verdict({ block_lan: true }, nom), nom).toBe(`${nom} ${LOCAL}`);
    for (const nom of ["224.0.0.9", "240.0.0.1"])
      expect(await verdict({ block_lan: true }, nom), nom).toBe(
        `address reserved to the host or its local network (${nom})`,
      );
    expect(await verdict({ block_lan: true }, "example.org")).toBeNull();
    expect(await verdict({ block_lan: true }, "docs.example")).toBeNull();
    expect(await verdict({ block_lan: true }, "azure.example")).toBeNull();
  });

  it("une adresse refusée parmi celles d'un nom suffit à le refuser", async () => {
    expect(await verdict({ block_lan: true }, "mixte-prive.example")).toBe(`mixte-prive.example ${LOCAL}`);
    expect(await verdict({}, "mixte-prive.example")).toBeNull();
  });

  it("profil protégé : adresses IPv6 écartées du verdict, nom seulement IPv6 refusé", async () => {
    for (const extra of [{ block_metadata: true }, { block_lan: true }, { block_host: true }]) {
      const v = await jugeRelaisBac(profil(extra), { allowlist: [], hote: hoteP, resoudre: resoudreP })(
        "double.example",
        443,
      );
      expect(v, JSON.stringify(extra)).toEqual({
        ok: true,
        adresse: "93.184.216.34",
        adresses: ["93.184.216.34"],
      });
      expect(await verdict(extra, "v6seul.example")).toBe(
        "v6seul.example has IPv6 addresses only, refused by the sandbox network",
      );
      expect(await verdict(extra, "2001:db8::99")).toContain("has IPv6 addresses only");
    }
  });

  it("profil sans protection : les adresses IPv6 sont gardées comme avant", async () => {
    const v = await jugeRelaisBac(profil(), { allowlist: [], hote: hoteP, resoudre: resoudreP })(
      "double.example",
      443,
    );
    expect(v).toEqual({ ok: true, adresse: "93.184.216.34", adresses: ["93.184.216.34", "2001:db8::50"] });
    expect(await verdict({}, "v6seul.example")).toBeNull();
  });

  it("la machine d'Elpis reste refusée, avec ou sans la case « hôte »", async () => {
    for (const extra of [{}, { block_host: true }])
      expect(await verdict(extra, "192.0.2.5")).toBe("address of the machine hosting Elpis (192.0.2.5)");
  });

  it("verdicts gardés par profil et par cases cochées : décocher une case change le verdict", async () => {
    const etat: Record<string, unknown> = {};
    const juge = jugeRelaisBac(profil(etat), { allowlist: [], hote: hoteP, resoudre: resoudreP });
    expect((await juge("prive.example", 443)).ok).toBe(true);
    etat["block_lan"] = true;
    expect(await juge("prive.example", 443)).toEqual({
      ok: false,
      motif: `prive.example ${LOCAL}`,
      journal: "prive.example is on the local network, refused by the sandbox network profile 'web'",
    });
    etat["block_lan"] = false;
    expect((await juge("prive.example", 443)).ok).toBe(true);
    etat["block_metadata"] = true;
    expect((await juge("prive.example", 443)).ok).toBe(true);
    expect((await juge("azure.example", 443)).ok).toBe(false);
  });

  it("modes autres que ouvert : cases sans effet", async () => {
    for (const mode of ["allowlist_ip", "none"]) {
      const v = await jugeRelaisBac(
        profil({
          mode,
          block_metadata: true,
          block_lan: true,
          block_host: true,
          ips: ["10.0.0.0/8"],
          domains: [],
        }),
        { allowlist: [], hote: hoteP, resoudre: resoudreP },
      )("prive.example", 443);
      expect(v.ok, mode).toBe(mode === "allowlist_ip");
    }
  });
});

describe("motifs vus par le modèle (page du relais, outils pw_*)", () => {
  const ID = "profil_2";
  const TABLE_M: Record<string, string[]> = {
    "pypi.org": ["151.101.0.223"],
    "ailleurs.example": ["93.184.216.40"],
    "meta.example": ["168.63.129.16"],
    "prive.example": ["10.1.2.3"],
    "v6seul.example": ["2001:db8::51"],
  };
  const resoudreM = async (nom: string): Promise<string[]> => {
    const a = TABLE_M[nom];
    if (a === undefined) throw new Error(`getaddrinfo ENOTFOUND ${nom}`);
    return a;
  };
  const hoteM: HoteNavigateur = { adresses: [adresseIpOuNul("192.0.2.5") as AdresseIp], reseaux: [] };
  const juger = (
    p: Record<string, unknown>,
    nom: string,
    port = 443,
  ): ReturnType<ReturnType<typeof jugeRelaisBac>> =>
    jugeRelaisBac(() => ({ id: ID, ips: [], domains: [], ports: [], ...p }) as never, {
      allowlist: [],
      hote: hoteM,
      resoudre: resoudreM,
    })(nom, port);
  const PROFIL = `the sandbox network profile '${ID}'`;
  /** Refus d'une règle du profil : profil, destination, port, motif vu par le modèle, texte du journal de l'hôte (celui d'avant). */
  const CAS: [Record<string, unknown>, string, number, string, string][] = [
    [
      { mode: "none" },
      "pypi.org",
      443,
      "the sandbox network is none: only sites served inside the sandbox (localhost) are reachable",
      `${PROFIL} has no network access: only sites served inside the sandbox (localhost) are reachable`,
    ],
    [
      { mode: "allowlist_ip", domains: ["pypi.org"], ports: [443] },
      "pypi.org",
      80,
      "port 80 is not one of the sandbox's allowed ports",
      `port 80 is not allowed by ${PROFIL}`,
    ],
    [
      { mode: "allowlist_ip", domains: ["pypi.org"] },
      "ailleurs.example",
      443,
      "ailleurs.example is not in the sandbox's allowed destinations",
      `ailleurs.example is not allowed by ${PROFIL}`,
    ],
    [
      { mode: "bridge", block_metadata: true },
      "meta.example",
      443,
      "meta.example is a cloud metadata address, refused by the sandbox network",
      `meta.example is a cloud metadata address, refused by ${PROFIL}`,
    ],
    [
      { mode: "bridge", block_lan: true },
      "prive.example",
      443,
      "prive.example is on the local network, refused by the sandbox network",
      `prive.example is on the local network, refused by ${PROFIL}`,
    ],
    [
      { mode: "bridge", block_host: true },
      "v6seul.example",
      443,
      "v6seul.example has IPv6 addresses only, refused by the sandbox network",
      `v6seul.example has IPv6 addresses only, refused by ${PROFIL}`,
    ],
  ];

  it("chaque règle du profil : motif dans les mots de la ligne réseau du modèle, texte du journal de l'hôte inchangé", async () => {
    for (const [p, nom, port, motif, journal] of CAS)
      expect(await juger(p, nom, port), `${JSON.stringify(p)} ${nom}:${port}`).toEqual({
        ok: false,
        motif,
        journal,
      });
  });

  it("garde : aucun motif vu par le modèle ne nomme le profil, quels que soient le mode, les protections et la destination", async () => {
    const profils = [
      { mode: "none" },
      { mode: "allowlist_ip", domains: ["pypi.org"], ports: [443] },
      { mode: "allowlist_ip", ips: ["10.0.0.0/8"] },
      { mode: "bridge" },
      { mode: "bridge", block_metadata: true, block_lan: true, block_host: true },
    ];
    const cibles: [string, number][] = [
      ...Object.keys(TABLE_M).map((nom): [string, number] => [nom, 443]),
      ["pypi.org", 80],
      ["introuvable.example", 443],
      ["192.0.2.5", 443],
      ["127.0.0.1", 443],
    ];
    const motifs = new Set<string>();
    for (const p of profils)
      for (const [nom, port] of cibles) {
        const v = await juger(p, nom, port);
        if (!v.ok) motifs.add(v.motif);
      }
    expect(motifs.size).toBeGreaterThanOrEqual(10);
    for (const m of motifs) expect(m).not.toMatch(new RegExp(`${ID}|profile '`, "u"));
  });
});

describe("adresses de l'hôte", () => {
  it("toutes celles d'os.networkInterfaces(), la boucle locale, et les réseaux des ponts déclarés dans /proc/net/route", async () => {
    const { adresses, reseaux } = await hostAddresses();
    const textes = new Set(adresses.map((a) => `${a.version}:${a.valeur}`));
    const attendues = Object.values(networkInterfaces())
      .flatMap((l) => l ?? [])
      .map((a) => adresseIpOuNul(a.address.split("%")[0] ?? ""))
      .filter((a): a is AdresseIp => a !== null);
    for (const a of attendues) expect(textes.has(`${a.version}:${a.valeur}`)).toBe(true);
    expect(textes.has(`4:${0x7f000001n}`)).toBe(true);
    if (!existsSync("/proc/net/route")) return;
    const route = readFileSync("/proc/net/route", "utf-8");
    const ponts = route
      .split("\n")
      .slice(1)
      .map((l) => l.trim().split(/\s+/u))
      .filter(
        ([nom, , gw, , , , , mq]) =>
          /^(docker|br-)/u.test(nom ?? "") && gw === "00000000" && mq !== "00000000",
      );
    expect(reseaux.filter((r) => r.version === 4).length).toBeGreaterThanOrEqual(ponts.length);
  });
});
