// SPDX-License-Identifier: MIT
/** packages/bac/test/silent-failures.test.ts — failures that used to vanish are traced and keep their fail-closed result. */
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { brancherJournal, journalStderr } from "@elpis/commun";
import { surchargerConfig } from "@elpis/config";
import { avecIdentite, brancherComptes, creerIdentite } from "@elpis/securite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { warnUnlessAbsent } from "../src/absence";
import { entreePermise, lireEntree } from "../src/durcissement";
import { domainesEpingles } from "../src/profils";
import { profilReseauEffectif } from "../src/registre";
import { seuilsDisque, DEFAUTS_DISQUE } from "../src/seuils-disque";
import { supprimerDossierBac } from "../src/suppression";
import { lireMarqueur } from "../src/travail";

let tmp = "";
let warnings: string[] = [];

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "elpis-silent-"));
  warnings = [];
  brancherJournal((d) => ({ ...journalStderr(d), warn: (...a: unknown[]) => warnings.push(a.join(" ")) }));
});

afterEach(() => {
  brancherJournal(null);
  rmSync(tmp, { recursive: true, force: true });
});

const errno = (code: string): NodeJS.ErrnoException => Object.assign(new Error(`${code}: boom`), { code });

describe("warnUnlessAbsent", () => {
  it("stays silent for a missing path and warns for any other filesystem failure", () => {
    warnUnlessAbsent("[test] absent-a", errno("ENOENT"));
    warnUnlessAbsent("[test] absent-b", errno("ENOTDIR"));
    expect(warnings).toEqual([]);
    warnUnlessAbsent("[test] denied", errno("EACCES"));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("[test] denied");
    expect(warnings[0]).toContain("EACCES");
  });
});

describe("hardening inspection", () => {
  it("an unreadable inspection is traced without its content and never counts as hardened", () => {
    expect(lireEntree("secret-looking\nnot json\n{")).toBeNull();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).not.toContain("secret-looking");
    expect(entreePermise("secret-looking\nnot json\n{", "10001:10001")).toBe(false);
  });
});

describe("pinned addresses label", () => {
  it("a corrupt label warns and yields null; an absent label is not an error", () => {
    expect(domainesEpingles("")).toBeNull();
    expect(warnings).toEqual([]);
    expect(domainesEpingles("{not json")).toBeNull();
    expect(warnings).toHaveLength(1);
  });
});

describe("disk thresholds", () => {
  it("an unreadable config falls back to the defaults and says so", () => {
    const restore = surchargerConfig({ CONFIG_JSON_PATH: path.join(tmp, "config.json") });
    try {
      writeFileSync(path.join(tmp, "config.json"), "{not json");
      expect(seuilsDisque()).toEqual(DEFAUTS_DISQUE);
    } finally {
      restore();
    }
  });
});

describe("marker reading", () => {
  it("a missing marker or a symlink is a quiet null; the path cannot be followed", () => {
    expect(lireMarqueur(path.join(tmp, "absent"))).toBeNull();
    writeFileSync(path.join(tmp, "real"), "x");
    symlinkSync(path.join(tmp, "real"), path.join(tmp, "link"));
    expect(lireMarqueur(path.join(tmp, "link"))).toBeNull();
    expect(warnings).toEqual([]);
  });
});

describe("supprimerDossierBac", () => {
  it("a missing folder is [false, null]; a folder that cannot be inspected reports its error", async () => {
    expect(await supprimerDossierBac(path.join(tmp, "absent"))).toEqual([false, null]);
    writeFileSync(path.join(tmp, "file"), "x");
    const [done, error] = await supprimerDossierBac(path.join(tmp, "file", "child"));
    expect(done).toBe(false);
    expect(error).toEqual(expect.any(String));
    mkdirSync(path.join(tmp, "ok"));
    expect(await supprimerDossierBac(path.join(tmp, "ok"))).toEqual([true, null]);
  });
});

describe("effective network profile", () => {
  const echec = { actif: true, identityForUsername: () => Promise.reject(new Error("core unreachable")) };
  afterEach(() => brancherComptes(null));

  it("a failed identity lookup never widens the network: isolated, and logged", async () => {
    brancherComptes({
      getUsernameById: async () => null,
      getUserIdByUsername: async () => null,
      getNetworkProfileId: async () => "open",
    });
    expect(await profilReseauEffectif(4242, "alice", echec)).toBe("isolated");
    expect(warnings).toHaveLength(1);
  });

  it("when the envelope says no imposition, the user's own profile is kept", async () => {
    brancherComptes({
      getUsernameById: async () => null,
      getUserIdByUsername: async () => null,
      getNetworkProfileId: async () => "open",
    });
    const identite = creerIdentite({ user_id: 4243, username: "bob", forced_network_profile_id: "" });
    const profil = await avecIdentite(identite, () => profilReseauEffectif(4243, "bob", echec));
    expect(profil).toBe("open");
  });
});
