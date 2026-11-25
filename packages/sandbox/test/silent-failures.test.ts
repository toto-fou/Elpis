// SPDX-License-Identifier: MIT
/** packages/sandbox/test/silent-failures.test.ts — failures that used to vanish are traced and keep their fail-closed result. */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { brancherJournal, journalStderr } from "@elpis/common";
import { surchargerConfig } from "@elpis/config";
import { avecIdentite, brancherComptes, creerIdentite } from "@elpis/security";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { warnUnlessAbsent } from "../src/absence";
import { entreePermise, lireEntree } from "../src/durcissement";
import { verifierMontages } from "../src/options-run";
import { domainesEpingles } from "../src/profils";
import { profilReseauEffectif } from "../src/registre";
import { seuilsDisque, DEFAUTS_DISQUE } from "../src/seuils-disque";
import { mettreBacDeCote, supprimerDossierBac } from "../src/suppression";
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
  it("an unreadable inspection is traced at debug without its content and never counts as hardened", () => {
    const debug: string[] = [];
    brancherJournal((d) => ({ ...journalStderr(d), debug: (...a: unknown[]) => debug.push(a.join(" ")) }));
    expect(lireEntree("secret-looking\nnot json\n{")).toBeNull();
    expect(lireEntree("one line")).toBeNull();
    expect(lireEntree("1\n2\n3")).toBeNull();
    expect(debug).toHaveLength(3);
    expect(debug.join("\n")).not.toContain("secret-looking");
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
      writeFileSync(
        path.join(tmp, "config.json"),
        JSON.stringify({ executors: { disk: { warn_pct: "abc" } } }),
      );
      expect(seuilsDisque()).toEqual(DEFAUTS_DISQUE);
      expect(warnings.some((w) => w.includes("warn_pct"))).toBe(true);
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
  it("a missing folder, or a path under a file, is [false, null]", async () => {
    expect(await supprimerDossierBac(path.join(tmp, "absent"))).toEqual([false, null]);
    writeFileSync(path.join(tmp, "file"), "x");
    expect(await supprimerDossierBac(path.join(tmp, "file", "child"))).toEqual([false, null]);
    mkdirSync(path.join(tmp, "ok"));
    expect(await supprimerDossierBac(path.join(tmp, "ok"))).toEqual([true, null]);
  });

  it.skipIf(process.getuid?.() === 0)(
    "a failure gives a generic message; the detail stays in the server log",
    async () => {
      const dossier = path.join(tmp, "bac");
      mkdirSync(path.join(dossier, "work"), { recursive: true });
      chmodSync(path.join(dossier, "work"), 0o000);
      try {
        const [done, error] = await supprimerDossierBac(dossier);
        expect(done).toBe(false);
        expect(error).toContain("administrateur");
        expect(error).not.toContain(tmp);
        expect(warnings.some((w) => w.includes("[admin]") && w.includes(tmp))).toBe(true);
      } finally {
        chmodSync(path.join(dossier, "work"), 0o700);
      }
    },
  );
});

describe("mettreBacDeCote", () => {
  it.skipIf(process.getuid?.() === 0)(
    "a failed second rename puts the first back and rethrows the original error",
    async () => {
      mkdirSync(path.join(tmp, "alice"));
      mkdirSync(path.join(tmp, "_snapshots", "alice"), { recursive: true });
      chmodSync(path.join(tmp, "_snapshots"), 0o500);
      try {
        await expect(mettreBacDeCote(tmp, "alice", 7, 1000)).rejects.toMatchObject({ code: "EACCES" });
        expect(existsSync(path.join(tmp, "alice"))).toBe(true);
      } finally {
        chmodSync(path.join(tmp, "_snapshots"), 0o700);
      }
    },
  );
});

describe.skipIf(process.getuid?.() === 0)("mount source verification", () => {
  it("an unreadable source is refused with the usual reason and the failure is logged", async () => {
    mkdirSync(path.join(tmp, "locked", "src"), { recursive: true });
    chmodSync(path.join(tmp, "locked"), 0o000);
    try {
      const r = await verifierMontages([
        `--mount=type=bind,source=${path.join(tmp, "locked", "src")},target=/mnt/x,readonly`,
      ]);
      expect(r.args).toEqual([]);
      expect(r.refus).toHaveLength(1);
      expect(warnings.some((w) => w.includes("mount source refused"))).toBe(true);
    } finally {
      chmodSync(path.join(tmp, "locked"), 0o700);
    }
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
