// SPDX-License-Identifier: MIT
/** apps/toolhost/test/browser-bac.test.ts — navigateur du bac côté hôte d'outils : certificat de l'autorité posé dans le dossier où le bac écrit sans jamais suivre de lien ; relais d'un compte inactif rendu ; autorité renouvelée avant son terme ; bac qui ne peut pas servir (navigateur non installé, Docker, image) dit avec son correctif. */
import { execFileSync } from "node:child_process";
import {
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import {
  ErreurLancement,
  reglagesNavigateurBac as montagesDuNavigateur,
  sandboxAdminConfigDepuis,
  UserSandbox,
} from "@elpis/sandbox";
import { executorsSection } from "@elpis/sandbox/test";
import { chargerAutorite, RelaisNavigateur, reglagesAutorite } from "@elpis/browser";

import { FauxCli } from "../../../packages/sandbox/test/aides";
import type { Regle } from "../../../packages/sandbox/test/aides";
import {
  arreterNavigateursBac,
  bacIndisponible,
  balayerNavigateursBac,
  dureeLiaisonMs,
  poserCertificat,
  poserRelaisPourTests,
  reglagesNavigateurBac,
  relaisDe,
  serviceDuCompte,
} from "../src/mcp/browser/bac";

const dossier = mkdtempSync(path.join(tmpdir(), "nav-bac-"));
afterAll(() => rmSync(dossier, { recursive: true, force: true }));

describe("certificat de l'autorité dans /run/elpis du bac", () => {
  it("lien posé par le bac remplacé sans être suivi, FIFO sans blocage, rotation signalée, aucun temporaire laissé", () => {
    const hote = path.join(dossier, "config.json");
    writeFileSync(hote, "{}", { mode: 0o600 });
    const ca = path.join(dossier, "browser-ca.crt");
    symlinkSync(hote, ca);
    expect(poserCertificat(ca, "PEM-1")).toBe(false);
    expect(readFileSync(hote, "utf8")).toBe("{}");
    expect(statSync(hote).mode & 0o777).toBe(0o600);
    expect(lstatSync(ca).isFile()).toBe(true);
    expect(readFileSync(ca, "utf8")).toBe("PEM-1");
    expect(statSync(ca).mode & 0o777).toBe(0o644);
    expect(poserCertificat(ca, "PEM-1")).toBe(false);
    expect(poserCertificat(ca, "PEM-2")).toBe(true);
    rmSync(ca);
    execFileSync("mkfifo", [ca]);
    expect(poserCertificat(ca, "PEM-2")).toBe(false);
    expect(readFileSync(ca, "utf8")).toBe("PEM-2");
    expect(readdirSync(dossier).sort()).toEqual(["browser-ca.crt", "config.json"]);
  });
});

describe("relais d'un compte inactif et autorité", () => {
  it("relais rendu (liaisons oubliées, socket fermé) une fois le service arrêté pour inactivité, pas avant", async () => {
    const ac = chargerAutorite(path.join(dossier, "ca"));
    const relais = new RelaisNavigateur({
      socket: path.join(dossier, "relais.sock"),
      jeton: "j",
      juger: async () => ({ ok: false, motif: "non" }),
      autorite: ac,
    });
    await relais.ouvrir();
    try {
      relais.lier({
        id: "l",
        nom: "s",
        kind: "http-auth",
        origines: ["https://a.example"],
        tls: "strict",
        substitut: null,
        resoudre: async () => null,
      });
      const t = Date.now();
      poserRelaisPourTests("inactif", relais, t);
      const terme = t + dureeLiaisonMs() + reglagesNavigateurBac.margeInactiviteMs;
      expect(await balayerNavigateursBac(terme - 1)).toEqual([]);
      expect(relaisDe("inactif")).toBe(relais);
      expect(await balayerNavigateursBac(terme + 1)).toEqual(["inactif"]);
      expect(relaisDe("inactif")).toBeNull();
      expect(relais.ids()).toEqual([]);
      expect(relais.ecoute()).toBe(false);
    } finally {
      await arreterNavigateursBac();
    }
  });

  it("autorité d'un an au plus, renouvelée quand il lui reste moins de 30 jours", () => {
    const d = path.join(dossier, "ca-terme");
    const a = chargerAutorite(d);
    expect(a.echeance - Date.now()).toBeLessThanOrEqual(reglagesAutorite.jours * 86400_000);
    expect(chargerAutorite(d).empreinte).toBe(a.empreinte);
    const b = chargerAutorite(d, a.echeance - 29 * 86400_000);
    expect(b.empreinte).not.toBe(a.empreinte);
    expect(statSync(path.join(d, "ca.key")).mode & 0o777).toBe(0o600);
    expect(readdirSync(d).sort()).toEqual(["ca.crt", "ca.key"]);
  });
});

describe("bac qui ne peut pas servir le navigateur : l'outil renvoie vers l'administrateur sans rien dire du mécanisme, jamais de repli", () => {
  const bac = (regles: Regle[] = []): UserSandbox =>
    new UserSandbox(
      1,
      "alice",
      path.join(dossier, "a", "work"),
      sandboxAdminConfigDepuis(executorsSection({})),
      null,
      {
        cli: new FauxCli(regles),
      },
    );
  /** Ni commande, ni nom de composant, ni chemin : le détail est au journal de l'hôte. */
  const ADMINISTRATEUR = {
    message: "The browser is not available on this Elpis server.",
    fix: "Tell the user to ask their administrator.",
  };

  it("Docker absent ou arrêté, image absente (sondés) : demander à l'administrateur ; sinon un nouvel essai, sans le détail de la panne", async () => {
    const absent = new ErreurLancement(
      Object.assign(new Error("spawn docker ENOENT"), { syscall: "spawn docker", code: "ENOENT" }),
      "docker",
    );
    for (const [b, panne] of [
      [bac(), absent],
      [bac([{ motif: ["version"], rc: 1, err: "Cannot connect to the Docker daemon" }]), new Error("x")],
    ] as const)
      expect(await bacIndisponible(b, panne)).toMatchObject(ADMINISTRATEUR);
    expect(
      await bacIndisponible(bac([{ motif: ["image", "inspect"], rc: 1 }]), new Error("x")),
    ).toMatchObject(ADMINISTRATEUR);
    for (const panne of [new Error("boom"), null])
      expect(await bacIndisponible(bac(), panne)).toMatchObject({
        message: "The browser of your sandbox could not be started.",
        fix: "Retry once; if it fails again, tell the user to ask their administrator.",
      });
  });

  it("navigateur non installé (headless shell absent) : refus avant tout appel au bac", async () => {
    montagesDuNavigateur.playwright = path.join(dossier, "ms-playwright-absent");
    try {
      await expect(serviceDuCompte("alice")).rejects.toMatchObject({
        name: "ErreurNavigateurBac",
        ...ADMINISTRATEUR,
      });
    } finally {
      montagesDuNavigateur.playwright = null;
      await arreterNavigateursBac();
    }
  });
});
