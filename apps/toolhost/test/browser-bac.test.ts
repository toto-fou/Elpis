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

import { afterAll, describe, expect, it, vi } from "vitest";

import {
  LaunchError,
  browserMountSources as montagesDuNavigateur,
  reviewNetwork,
  setProfileSource,
  UserSandbox,
} from "@elpis/sandbox";
import { FauxCli, sandboxConfigOf } from "@elpis/sandbox/test";
import type { Regle } from "@elpis/sandbox/test";
import { loadAuthority, BrowserRelay, authoritySettings } from "@elpis/browser";
import { overrideConfig } from "@elpis/config";

import {
  accountJudge,
  closeBrowserRelays,
  reviewBrowserNetworks,
  sandboxUnavailable,
  sweepIdleRelays,
  bindingLifetimeMs,
  writeCertificate,
  setRelayForTests,
  browserTimings,
  relayOf,
  accountService,
} from "../src/mcp/browser/sandbox-service";

const dossier = mkdtempSync(path.join(tmpdir(), "nav-bac-"));
afterAll(() => rmSync(dossier, { recursive: true, force: true }));

describe("certificat de l'autorité dans /run/elpis du bac", () => {
  it("lien posé par le bac remplacé sans être suivi, FIFO sans blocage, rotation signalée, aucun temporaire laissé", () => {
    const hote = path.join(dossier, "config.json");
    writeFileSync(hote, "{}", { mode: 0o600 });
    const ca = path.join(dossier, "browser-ca.crt");
    symlinkSync(hote, ca);
    expect(writeCertificate(ca, "PEM-1")).toBe(false);
    expect(readFileSync(hote, "utf8")).toBe("{}");
    expect(statSync(hote).mode & 0o777).toBe(0o600);
    expect(lstatSync(ca).isFile()).toBe(true);
    expect(readFileSync(ca, "utf8")).toBe("PEM-1");
    expect(statSync(ca).mode & 0o777).toBe(0o644);
    expect(writeCertificate(ca, "PEM-1")).toBe(false);
    expect(writeCertificate(ca, "PEM-2")).toBe(true);
    rmSync(ca);
    execFileSync("mkfifo", [ca]);
    expect(writeCertificate(ca, "PEM-2")).toBe(false);
    expect(readFileSync(ca, "utf8")).toBe("PEM-2");
    expect(readdirSync(dossier).sort()).toEqual(["browser-ca.crt", "config.json"]);
  });
});

describe("relais d'un compte inactif et autorité", () => {
  it("relais rendu (liaisons oubliées, socket fermé) une fois le service arrêté pour inactivité, pas avant", async () => {
    const ac = loadAuthority(path.join(dossier, "ca"));
    const relais = new BrowserRelay({
      socket: path.join(dossier, "relais.sock"),
      token: "j",
      judge: async () => ({ ok: false, rule: "list", reason: "non" }),
      authority: ac,
    });
    await relais.open();
    try {
      relais.bind({
        id: "l",
        nom: "s",
        kind: "http-auth",
        origins: ["https://a.example"],
        tls: "strict",
        placeholder: null,
        durationMs: 15 * 60_000,
        resoudre: async () => null,
      });
      const t = Date.now();
      setRelayForTests("inactif", relais, t);
      const terme = t + bindingLifetimeMs() + browserTimings.idleMarginMs;
      expect(await sweepIdleRelays(terme - 1)).toEqual([]);
      expect(relayOf("inactif")).toBe(relais);
      expect(await sweepIdleRelays(terme + 1)).toEqual(["inactif"]);
      expect(relayOf("inactif")).toBeNull();
      expect(relais.ids()).toEqual([]);
      expect(relais.listening()).toBe(false);
    } finally {
      await closeBrowserRelays();
    }
  });

  it("autorité d'un an au plus, renouvelée quand il lui reste moins de 30 jours", () => {
    const d = path.join(dossier, "ca-terme");
    const a = loadAuthority(d);
    expect(a.echeance - Date.now()).toBeLessThanOrEqual(authoritySettings.days * 86400_000);
    expect(loadAuthority(d).empreinte).toBe(a.empreinte);
    const b = loadAuthority(d, a.echeance - 29 * 86400_000);
    expect(b.empreinte).not.toBe(a.empreinte);
    expect(statSync(path.join(d, "ca.key")).mode & 0o777).toBe(0o600);
    expect(readdirSync(d).sort()).toEqual(["ca.crt", "ca.key"]);
  });
});

describe("profil réseau changé pendant que le navigateur tourne", () => {
  it("connexions coupées une fois, puis jugées sous le nouveau profil ; rien tant qu'il reste le même", async () => {
    const configuration = path.join(dossier, "profils.json");
    const network_profiles = [
      { id: "isolated", name: "Isolé", mode: "none" },
      { id: "web", name: "Web", mode: "bridge" },
    ];
    writeFileSync(configuration, JSON.stringify({ executors: { network_profiles } }));
    const restaurer = overrideConfig({ CONFIG_JSON_PATH: configuration });
    let profil = "web";
    setProfileSource(async () => profil);
    const relais = new BrowserRelay({
      socket: path.join(dossier, "relais-profil.sock"),
      token: "j",
      judge: accountJudge("alice"),
      authority: loadAuthority(path.join(dossier, "ca")),
    });
    const coupures = vi.spyOn(relais, "cut");
    try {
      const sb = new UserSandbox(1, "alice", path.join(dossier, "b", "work"), sandboxConfigOf({}), {
        cli: new FauxCli([]),
      });
      setRelayForTests("alice", relais, Date.now(), sb);
      expect(await accountJudge("alice")("8.8.8.8", 443)).toMatchObject({ ok: true });
      await reviewBrowserNetworks();
      expect(coupures).not.toHaveBeenCalled();
      profil = "isolated";
      await reviewNetwork(1);
      await reviewBrowserNetworks();
      await reviewBrowserNetworks();
      expect(coupures).toHaveBeenCalledTimes(1);
      expect(await accountJudge("alice")("8.8.8.8", 443)).toMatchObject({ ok: false });
      // Allowed then withdrawn between two reviews: what was opened in between is cut too.
      for (profil of ["web", "isolated"]) {
        await reviewNetwork(1);
        await accountJudge("alice")("8.8.8.8", 443);
      }
      await reviewBrowserNetworks();
      expect(coupures).toHaveBeenCalledTimes(2);
    } finally {
      setRelayForTests("alice", relais, 0);
      setProfileSource(async () => null);
      restaurer();
      await relais.open();
      await closeBrowserRelays();
    }
  });
});

describe("bac qui ne peut pas servir le navigateur : l'outil renvoie vers l'administrateur sans rien dire du mécanisme, jamais de repli", () => {
  const bac = (regles: Regle[] = []): UserSandbox =>
    new UserSandbox(1, "alice", path.join(dossier, "a", "work"), sandboxConfigOf({}), {
      cli: new FauxCli(regles),
    });
  /** Ni commande, ni nom de composant, ni chemin : le détail est au journal de l'hôte. */
  const ADMINISTRATEUR = {
    message: "The browser is not available on this Elpis server.",
    fix: "Tell the user to ask their administrator.",
  };

  it("Docker absent ou arrêté, image absente (sondés) : demander à l'administrateur ; sinon un nouvel essai, sans le détail de la panne", async () => {
    const absent = new LaunchError(
      Object.assign(new Error("spawn docker ENOENT"), { syscall: "spawn docker", code: "ENOENT" }),
      "docker",
    );
    for (const [b, panne] of [
      [bac(), absent],
      [bac([{ motif: ["version"], rc: 1, err: "Cannot connect to the Docker daemon" }]), new Error("x")],
    ] as const)
      expect(await sandboxUnavailable(b, panne)).toMatchObject(ADMINISTRATEUR);
    expect(
      await sandboxUnavailable(bac([{ motif: ["image", "inspect"], rc: 1 }]), new Error("x")),
    ).toMatchObject(ADMINISTRATEUR);
    for (const panne of [new Error("boom"), null])
      expect(await sandboxUnavailable(bac(), panne)).toMatchObject({
        message: "The browser of your sandbox could not be started.",
        fix: "Retry once; if it fails again, tell the user to ask their administrator.",
      });
  });

  it("navigateur non installé (headless shell absent) : refus avant tout appel au bac", async () => {
    montagesDuNavigateur.playwright = path.join(dossier, "ms-playwright-absent");
    try {
      await expect(accountService("alice")).rejects.toMatchObject({
        name: "BrowserUnavailable",
        ...ADMINISTRATEUR,
      });
    } finally {
      montagesDuNavigateur.playwright = null;
      await closeBrowserRelays();
    }
  });
});
