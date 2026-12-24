// SPDX-License-Identifier: MIT
/** apps/core/test/comptes-separes.test.ts — un compte par service (`ELPIS_GROUPE_DONNEES`, ici le groupe principal de ce compte) : base SQLite, verrous, journal de sécurité, graphiques et mot de passe de base ouverts au groupe ; compte unique inchangé. */
import {
  chmodSync,
  closeSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { overrideConfig } from "@elpis/config";
import { hardenPermissions } from "@elpis/db";
import { stopAudit, auditEvent, configureAudit, openFolderUnder } from "@elpis/security";
import { VerrouFichier } from "@elpis/locks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { chartsDir, saveChartConfig } from "../src/charts/moteur/cache";
import { savePassword } from "../src/ops/bascule";

const GID = process.getgid?.() ?? 0;
let dossier = "";

const mode = (p: string): number => statSync(p).mode & 0o7777;

beforeEach(() => {
  dossier = mkdtempSync(join(tmpdir(), "elpis-comptes-"));
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dossier, { recursive: true, force: true });
});

describe("sous le groupe des données", () => {
  beforeEach(() => {
    vi.stubEnv("ELPIS_GROUPE_DONNEES", String(GID));
  });

  it("base SQLite et annexes en 0660 ; user_db laissé à l'installation", () => {
    const userDb = join(dossier, "user_db");
    mkdirSync(userDb, { mode: 0o771 });
    chmodSync(userDb, 0o771);
    const base = join(userDb, "app.db");
    expect(hardenPermissions(base, dossier)).toEqual([]);
    expect(mode(base)).toBe(0o660);
    writeFileSync(`${base}-wal`, "");
    chmodSync(`${base}-wal`, 0o664);
    expect(hardenPermissions(base, dossier)).toEqual([`${base}-wal`]);
    expect([mode(`${base}-wal`), mode(userDb)]).toEqual([0o660, 0o771]);
  });

  it("fichier de verrou lisible par les autres services (0660)", async () => {
    const p = join(dossier, "partage.lock");
    const v = new VerrouFichier(p);
    await v.acquerir();
    try {
      expect(mode(p)).toBe(0o660);
    } finally {
      await v.rendre();
    }
  });

  it("journal de sécurité : fichier du jour 0660 (les trois services y ajoutent), dossier créé 0770", () => {
    const audit = join(dossier, "audit");
    configureAudit({ auditDir: audit, hmacKeyPath: join(dossier, "absente") });
    const avant = process.umask(0o077);
    try {
      auditEvent({ userId: null, username: null, action: "a" });
    } finally {
      process.umask(avant);
      stopAudit();
    }
    const [nom] = readdirSync(audit);
    expect([mode(audit), mode(join(audit, nom as string))]).toEqual([0o770, 0o660]);
  });

  it("a folder opened under a root with a mode gets that mode", () => {
    const fd = openFolderUnder(dossier, "a/b", { creer: true, modeDossier: 0o750 });
    closeSync(fd);
    expect(mode(join(dossier, "a", "b"))).toBe(0o750);
  });

  it("graphiques lisibles par l'hôte d'outils (0750/0640), mot de passe de base lisible par le groupe (0640)", () => {
    vi.stubEnv("CHART_CACHE_DIR", join(dossier, "graphiques"));
    const id = saveChartConfig({ series: [] }, "alice");
    const d = chartsDir("alice");
    expect([mode(join(dossier, "graphiques")), mode(d), mode(join(d, `${id}.json`))]).toEqual([
      0o750, 0o750, 0o640,
    ]);
    const restaurer = overrideConfig({ DB_PATH: join(dossier, "app.db") });
    try {
      savePassword("x");
      expect(mode(join(dossier, ".db_password"))).toBe(0o640);
    } finally {
      restaurer();
    }
  });
});

describe("compte unique : modes d'aujourd'hui", () => {
  it("base 0600, verrou 0600, graphiques 0700/0600", async () => {
    const base = join(dossier, "user_db", "app.db");
    hardenPermissions(base, dossier);
    expect([mode(base), mode(join(dossier, "user_db"))]).toEqual([0o600, 0o700]);
    const p = join(dossier, "seul.lock");
    const v = new VerrouFichier(p);
    await v.acquerir();
    expect(mode(p)).toBe(0o600);
    await v.rendre();
    vi.stubEnv("CHART_CACHE_DIR", join(dossier, "graphiques"));
    const id = saveChartConfig({ series: [] }, "bob");
    expect([mode(chartsDir("bob")), mode(join(chartsDir("bob"), `${id}.json`))]).toEqual([0o700, 0o600]);
  });
});

describe("mot de passe de base écrit sans suivre de lien", () => {
  it("lien planté au nom final : remplacé par un fichier neuf (0600, 0640 sous le groupe), sa cible intacte", () => {
    const ailleurs = join(dossier, "ailleurs");
    writeFileSync(ailleurs, "intact");
    symlinkSync(ailleurs, join(dossier, ".db_password"));
    symlinkSync(ailleurs, join(dossier, ".db_password.pending"));
    const restaurer = overrideConfig({ DB_PATH: join(dossier, "app.db") });
    try {
      savePassword("mdp");
      vi.stubEnv("ELPIS_GROUPE_DONNEES", String(GID));
      savePassword("mdp-en-attente", true);
    } finally {
      restaurer();
    }
    const etat = (nom: string): [boolean, number, string] => {
      const p = join(dossier, nom);
      return [lstatSync(p).isFile(), mode(p), readFileSync(p, "utf8")];
    };
    expect([etat(".db_password"), etat(".db_password.pending")]).toEqual([
      [true, 0o600, "mdp"],
      [true, 0o640, "mdp-en-attente"],
    ]);
    expect(readFileSync(ailleurs, "utf8")).toBe("intact");
  });
});
