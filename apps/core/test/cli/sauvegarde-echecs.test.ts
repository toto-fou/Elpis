// SPDX-License-Identifier: MIT
/** apps/core/test/cli/sauvegarde-echecs.test.ts — échecs et cas limites des sauvegardes : archive supprimée sur échec, base vivante intacte, sessions coupées dès la base remplacée, base serveur refusée, mémoire au dossier de l'instance, dossier des bacs laissé à l'hôte d'outils avec un compte par service, verrou d'envoi, planificateur, instantané PostgreSQL. */
import {
  chmodSync,
  chownSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import Database from "better-sqlite3";

import type { Dict } from "@elpis/common";
import { CONFIG_ILLISIBLE, invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { initialiserBase, ouvrirBase } from "@elpis/db";
import type { Base } from "@elpis/db";
import { PG_DE_TEST } from "@elpis/db/test";
import { VerrouFichier } from "@elpis/locks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { savePassword, startJob } from "../../src/ops/bascule";
import type { Cible } from "../../src/ops/transfert";
import { ligneSession } from "@elpis/auth";
import { restoreFromZip } from "../../src/ops/restauration";
import type { DossiersRestauration } from "../../src/ops/restauration";
import { brancherTravail, makeBackupZip } from "../../src/ops/sauvegarde";
import {
  boucleSauvegarde,
  dueNow,
  getRemoteConfig,
  recordLastSend,
  reglerSauvegardeDistantePourTests,
  runSend,
  runTest,
  saveRemoteConfig,
  sendLockPath,
  storeRsyncPassword,
  storeSshKey,
} from "../../src/ops/sauvegarde-distante";
import { ecrireSous, ErreurCheminBac, parcourirSous } from "@elpis/security";
import { EcrivainZip, LecteurZip } from "../../src/ops/zip-disque";
import { journalMuet } from "../aides";
import { creerBasePg, supprimerBasePg } from "./pg";
import { ecrireZip } from "@elpis/common";

let R: string;
let base: Base;
let restaurer: () => void;
const DATE: [number, number, number, number, number, number] = [2020, 1, 1, 0, 0, 0];

function zipDe(entrees: [string, Buffer | string][]): Buffer {
  return ecrireZip(
    entrees.map(([nom, d]) => ({
      nom,
      donnees: typeof d === "string" ? Buffer.from(d) : d,
      dateHeure: DATE,
      attributsExternes: 0o600 << 16,
    })),
  );
}

function baseSqlite(lignes: [number, string][], index = false): Buffer {
  const p = join(R, `fab-${Math.random().toString(36).slice(2)}.db`);
  const db = new Database(p);
  db.exec("CREATE TABLE users(id INTEGER PRIMARY KEY, username TEXT)");
  if (index) db.exec("CREATE INDEX i_nom ON users(username)");
  const ins = db.prepare("INSERT INTO users VALUES (?, ?)");
  for (const [id, u] of lignes) ins.run(id, u);
  db.close();
  const octets = readFileSync(p);
  rmSync(p);
  return octets;
}

async function baseElpis(lignes: [number, string][]): Promise<Buffer> {
  const p = join(R, `elpis-${Math.random().toString(36).slice(2)}.db`);
  const b = ouvrirBase({ backend: "sqlite", path: p });
  await initialiserBase(b);
  for (const [id, u] of lignes)
    await b.exec(
      `INSERT INTO users(id, username, pass_salt, pass_hash, created_at, is_admin) VALUES (${id},'${u}','s','h',0,0)`,
    );
  await b.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  await b.fermer();
  const octets = readFileSync(p);
  rmSync(p, { force: true });
  rmSync(`${p}-wal`, { force: true });
  rmSync(`${p}-shm`, { force: true });
  return octets;
}

function dossiers(): DossiersRestauration {
  return {
    dbPath: join(R, "user_db", "app.db"),
    userDbDir: join(R, "user_db"),
    sandboxDir: join(R, "sb"),
    memoryDir: join(R, "memoire"),
    globalSkillsDir: join(R, "user_db", "global_skills"),
    mcpDir: join(R, "mcp"),
    skinsDir: join(R, "skins"),
    skillsDir: join(R, "skills"),
  };
}

beforeEach(async () => {
  R = mkdtempSync(join(tmpdir(), "elpis-sauvegarde-echecs-"));
  mkdirSync(join(R, "user_db"));
  writeFileSync(join(R, "config.json"), "{}");
  restaurer = surchargerConfig({
    CONFIG_JSON_PATH: join(R, "config.json"),
    DB_PATH: join(R, "user_db", "app.db"),
    DB_BACKEND: "sqlite",
    PROJECT_ROOT: R,
    SANDBOX_DIR: join(R, "sb"),
    MCP_SERVERS_DIR: join(R, "mcp"),
    SKINS_DIR: join(R, "skins"),
    USER_SKILLS_DIR: join(R, "skills"),
  });
  invalidateConfigCache();
  base = ouvrirBase({ backend: "sqlite", path: join(R, "user_db", "app.db") });
  await initialiserBase(base);
  await base.exec(
    "INSERT INTO users(id, username, pass_salt, pass_hash, created_at, is_admin) VALUES (1,'alice','s','h',0,1)",
  );
});

afterEach(async () => {
  reglerSauvegardeDistantePourTests({ horloge: null });
  await base.fermer();
  restaurer();
  invalidateConfigCache();
  rmSync(R, { recursive: true, force: true });
});

describe("sauvegarde : échecs", () => {
  it("un fichier daté d'avant 1980 dans user_db fait échouer la sauvegarde comme zf.write, sans laisser d'archive", async () => {
    writeFileSync(join(R, "user_db", "ancien.txt"), "x");
    utimesSync(join(R, "user_db", "ancien.txt"), 100, 100);
    const dossier = join(R, "archives");
    mkdirSync(dossier);
    await expect(makeBackupZip(base, "db", { dossier })).rejects.toThrow(
      "ZIP does not support timestamps before 1980",
    );
    expect(readdirSync(dossier)).toEqual([]);
  });

  it("une base illisible n'est pas une sauvegarde : nom sans succès, motif dans les avertissements", async () => {
    await base.fermer();
    writeFileSync(join(R, "user_db", "app.db"), "pas une base");
    base = ouvrirBase({ backend: "sqlite", path: join(R, "user_db", "vide.db") });
    const { chemin, nom } = await makeBackupZip(base, "db", { dossier: R, maintenant: () => 1_800_000_000 });
    const zf = await LecteurZip.ouvrir(chemin);
    const avert = (await zf.lireNom("backup-warnings.txt")).toString();
    expect([nom, zf.noms().some((n) => n.startsWith("db/")), avert]).toEqual([
      "backup_db_1800000000.zip",
      false,
      `Fichiers ignorés (illisibles depuis l'hôte) :\n${join(R, "user_db", "app.db")} — instantané impossible : file is not a database\n`,
    ]);
    await zf.fermer();
    rmSync(chemin);
  });
});

describe("restauration : base vivante et cas limites", () => {
  it("la base vivante restaurée reste en WAL et la connexion ouverte voit les comptes restaurés", async () => {
    const z = join(R, "r.zip");
    writeFileSync(z, zipDe([["db/app.db", await baseElpis([[5, "zoé"]])]]));
    const r = await restoreFromZip(z, "db", dossiers(), base);
    expect([r.restored, r.errors, r.dbReplaced]).toEqual([["db/app.db"], [], true]);
    expect(await base.valeurs("SELECT id, username FROM users")).toEqual([[5, "zoé"]]);
    expect(await base.valeurs("PRAGMA journal_mode")).toEqual([["wal"]]);
  });

  it("une erreur après le remplacement de la base (/work par l'agent) laisse toutes les sessions coupées", async () => {
    const z = join(R, "r.zip");
    writeFileSync(
      z,
      zipDe([
        ["db/app.db", await baseElpis([[5, "zoe"]])],
        ["sandboxes/zoe/work/a.txt", "a"],
      ]),
    );
    brancherTravail({
      sauvegarder: () => Promise.resolve(false),
      restaurer: () => Promise.reject(new Error("agent perdu")),
    });
    try {
      await expect(restoreFromZip(z, "full", dossiers(), base)).rejects.toThrow("agent perdu");
    } finally {
      brancherTravail(null);
    }
    expect(await base.valeurs("SELECT username FROM users")).toEqual([["zoe"]]);
    const cfg = JSON.parse(readFileSync(join(R, "config.json"), "utf8")) as {
      security?: { session?: { global_min_ts?: number } };
    };
    expect(cfg.security?.session?.global_min_ts).toBeGreaterThan(0);
  });

  it("une sauvegarde d'avant la connexion d'entreprise est remise à niveau : la ligne de session se lit, le schéma est complet", async () => {
    const p = join(R, "ancienne.db");
    const b = ouvrirBase({ backend: "sqlite", path: p });
    await initialiserBase(b);
    await b.exec(
      "INSERT INTO users(id, username, pass_salt, pass_hash, created_at, is_admin) VALUES (5,'zoé','s','h',0,0)",
    );
    await b.exec("DROP TABLE user_identities");
    await b.exec("ALTER TABLE users DROP COLUMN suspended_at");
    await b.exec("ALTER TABLE users DROP COLUMN suspended_by");
    await b.exec("DELETE FROM schema_migrations WHERE name >= '0032'");
    await b.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    await b.fermer();
    const octets = readFileSync(p);
    const z = join(R, "ancienne.zip");
    writeFileSync(z, zipDe([["db/app.db", octets]]));
    const r = await restoreFromZip(z, "db", dossiers(), base);
    expect([r.restored, r.errors, r.dbReplaced]).toEqual([["db/app.db"], [], true]);
    expect((await ligneSession(base, 5))?.["username"]).toBe("zoé");
    expect(await base.valeurs("SELECT COUNT(*) FROM user_identities")).toEqual([[0]]);
    expect(await base.valeurs("SELECT suspended_at FROM users WHERE id = 5")).toEqual([[0]]);
    expect(await base.valeurs("SELECT COUNT(*) FROM schema_migrations WHERE name >= '0032'")).not.toEqual([
      [0],
    ]);
  });

  it("copie corrompue (integrity_check) ou base active sur un serveur : base vivante intacte, le reste restauré", async () => {
    const p = join(R, "c.db");
    writeFileSync(
      p,
      baseSqlite(
        [
          [1, "b"],
          [2, "a"],
        ],
        true,
      ),
    );
    const db = new Database(p);
    db.unsafeMode(true);
    db.pragma("writable_schema = ON");
    db.prepare("UPDATE sqlite_master SET sql = 'CREATE INDEX i_nom ON users(id)' WHERE name = 'i_nom'").run();
    db.close();
    const octets = readFileSync(p);
    const z = join(R, "r.zip");
    writeFileSync(
      z,
      zipDe([
        ["db/app.db", octets],
        ["user_db/a.txt", "a"],
      ]),
    );
    const r = await restoreFromZip(z, "db", dossiers(), base);
    expect(r.dbReplaced).toBe(false);
    expect(r.errors[0]).toMatch(/^db\/app\.db: base de la sauvegarde corrompue : /u);
    expect(r.restored).toEqual(["user_db/a.txt"]);
    expect(await base.valeurs("SELECT id, username FROM users")).toEqual([[1, "alice"]]);
    const retour = surchargerConfig({ DB_BACKEND: "postgres" });
    try {
      writeFileSync(z, zipDe([["db/app.db", baseSqlite([[9, "x"]])]]));
      const r2 = await restoreFromZip(z, "full", dossiers(), base);
      expect([r2.restored, r2.errors]).toEqual([
        [],
        [
          "db/app.db: base active sur postgres — restauration de la base refusée (revenir à SQLite, restaurer, puis migrer)",
        ],
      ]);
    } finally {
      retour();
    }
    expect(await base.valeurs("SELECT id FROM users")).toEqual([[1]]);
  });

  it("membre au CRC faux : archive refusée (BadZipFile) avant toute écriture, base vivante comprise", async () => {
    const brut = zipDe([
      ["db/app.db", baseSqlite([[8, "remplaçante"]])],
      ["mcp_custom_servers/a.py", "a"],
      ["mcp_custom_servers/b.py", "bbbb"],
    ]);
    const i = brut.lastIndexOf(Buffer.from("mcp_custom_servers/b.py"));
    brut.writeUInt32LE((brut.readUInt32LE(i - 30) + 1) >>> 0, i - 30);
    const z = join(R, "r.zip");
    writeFileSync(z, brut);
    await expect(restoreFromZip(z, "full", dossiers(), base)).rejects.toMatchObject({ type: "BadZipFile" });
    expect(existsSync(join(R, "mcp", "a.py"))).toBe(false);
    expect(await base.valeurs("SELECT id FROM users")).toEqual([[1]]);
    const r = await restoreFromZip(z, "db", dossiers(), base);
    expect([r.restored, r.dbReplaced]).toEqual([["db/app.db"], true]);
  });

  it("user_db restauré par un nouveau fichier renommé (0600), jamais écrit en place ; un dossier à sa place refusé", async () => {
    const autre = join(R, "user_db", "autre");
    writeFileSync(autre, "autre");
    linkSync(autre, join(R, "user_db", "lie"));
    mkdirSync(join(R, "user_db", "dossier"));
    const z = join(R, "r.zip");
    writeFileSync(
      z,
      zipDe([
        ["user_db/lie", "neuf"],
        ["user_db/dossier", "x"],
      ]),
    );
    const r = await restoreFromZip(z, "full", dossiers(), base);
    expect([r.restored, r.errors]).toEqual([
      ["user_db/lie"],
      [
        `user_db/dossier: EISDIR: illegal operation on a directory, open '${realpathSync(join(R, "user_db", "dossier"))}'`,
      ],
    ]);
    expect([
      readFileSync(join(R, "user_db", "lie"), "utf8"),
      statSync(join(R, "user_db", "lie")).mode & 0o777,
    ]).toEqual(["neuf", 0o600]);
    expect(readFileSync(autre, "utf8")).toBe("autre");
    expect(readdirSync(join(R, "user_db")).filter((n) => n.endsWith(".tmp"))).toEqual([]);
  });

  it("mémoire des comptes au dossier de l'instance, qu'elle vienne de user_db/memoire ou de sandboxes/<compte>/memory ; historique des fichiers ni sauvegardé ni restauré", async () => {
    mkdirSync(join(R, "user_db", "file_history", "1"), { recursive: true });
    writeFileSync(join(R, "user_db", "file_history", "1", "index.json"), "{}");
    const archive = await makeBackupZip(base, "db");
    const lu = await LecteurZip.ouvrir(archive.chemin);
    try {
      expect(lu.noms().filter((n) => n.includes("file_history"))).toEqual([]);
    } finally {
      await lu.fermer();
      rmSync(archive.chemin);
    }
    const z = join(R, "r.zip");
    writeFileSync(
      z,
      zipDe([
        ["user_db/memoire/alice/memory/USER.md", "nouvelle"],
        ["user_db/file_history/1/index.json", "{}"],
        ["sandboxes/bob/memory/scopes/abc/MEMORY.md", "ancienne"],
        ["sandboxes/carol/.memory/MEMORY.md", "héritée"],
        ["sandboxes/_x/memory/USER.md", "tiret bas"],
        ["sandboxes/bob/.work-migrated", "1"],
      ]),
    );
    rmSync(join(R, "user_db", "file_history"), { recursive: true });
    const r = await restoreFromZip(z, "full", dossiers(), base);
    expect(r.errors).toEqual([]);
    expect(
      [
        "alice/memory/USER.md",
        "bob/memory/scopes/abc/MEMORY.md",
        "carol/.memory/MEMORY.md",
        "_x/memory/USER.md",
      ].map((p) => readFileSync(join(R, "memoire", p), "utf8")),
    ).toEqual(["nouvelle", "ancienne", "héritée", "tiret bas"]);
    expect([
      existsSync(join(R, "user_db", "memoire")),
      existsSync(join(R, "user_db", "file_history")),
    ]).toEqual([false, false]);
    expect([
      existsSync(join(R, "sb", "bob", "memory")),
      readFileSync(join(R, "sb", "bob", ".work-migrated"), "utf8"),
    ]).toEqual([false, "1"]);
  });

  it("dossiers de l'hôte d'outils à la racine des bacs (verrous, cache des aperçus) : ni sauvegardés ni signalés comme ignorés", async () => {
    for (const f of [
      ".write_locks/abc.lock",
      ".lifecycle_locks/u1.lock",
      ".office-cache/u/alice/x",
      "alice/note",
    ]) {
      mkdirSync(join(R, "sb", f, ".."), { recursive: true });
      writeFileSync(join(R, "sb", f), "v");
      if (!f.startsWith("alice")) chmodSync(join(R, "sb", f), 0o000);
    }
    const { chemin } = await makeBackupZip(base, "sandboxes", { dossier: R });
    const zf = await LecteurZip.ouvrir(chemin);
    try {
      const avert = zf.noms().includes("backup-warnings.txt")
        ? (await zf.lireNom("backup-warnings.txt")).toString()
        : "";
      expect(zf.noms().filter((n) => n.startsWith("sandboxes/"))).toEqual(["sandboxes/alice/note"]);
      expect(avert).not.toMatch(/write_locks|lifecycle_locks|office-cache/u);
    } finally {
      await zf.fermer();
    }
  });

  it("compte unique : les dossiers de l'hôte d'outils d'une ancienne archive ne sont jamais restaurés", async () => {
    const z = join(R, "r.zip");
    writeFileSync(
      z,
      zipDe([
        ["sandboxes/.write_locks/abc.lock", "v"],
        ["sandboxes/.lifecycle_locks/u1.lock", "v"],
        ["sandboxes/.office-cache/u/alice/x", "v"],
        ["sandboxes/.elpis-relay/x", "v"],
        ["sandboxes/.dl_spool/x", "v"],
        ["sandboxes/alice/note", "n"],
      ]),
    );
    const r = await restoreFromZip(z, "sandboxes", dossiers(), base);
    expect([r.restored, r.errors]).toEqual([["sandboxes/alice/note"], []]);
    expect(readdirSync(join(R, "sb"))).toEqual(["alice"]);
  });

  it("un compte par service : du dossier des bacs, seules la mémoire et /work (par l'hôte d'outils) sont restaurées, instantanés signalés", async () => {
    vi.stubEnv("ELPIS_GROUPE_DONNEES", String(process.getgid?.() ?? 0));
    const lots: [number, string[]][] = [];
    brancherTravail({
      sauvegarder: () => Promise.resolve(false),
      restaurer: (uid, lot, _lire, restored) => {
        lots.push([uid, lot.map(([, rel]) => rel)]);
        for (const [entree] of lot) restored.push(entree);
        return Promise.resolve();
      },
    });
    try {
      const z = join(R, "r.zip");
      writeFileSync(
        z,
        zipDe([
          ["sandboxes/alice/memory/USER.md", "mémoire"],
          ["sandboxes/_x/memory/USER.md", "tiret bas"],
          ["sandboxes/.supprime-3-1/memory/USER.md", "mise de côté"],
          ["sandboxes/alice/work/projet/f", "w"],
          ["sandboxes/alice/.work-modes-v1", "10001:10001"],
          ["sandboxes/alice/skills/s/SKILL.md", "s"],
          ["sandboxes/.office-cache/u/alice/x", "c"],
          ["sandboxes/_snapshots/alice/1.tar.zst", "i"],
          ["sandboxes/_snapshots/alice/1.json", "{}"],
        ]),
      );
      const r = await restoreFromZip(z, "sandboxes", dossiers(), base, journalMuet);
      expect(r.restored).toEqual([
        "sandboxes/alice/memory/USER.md",
        "sandboxes/_x/memory/USER.md",
        "sandboxes/alice/work/projet/f",
      ]);
      expect(r.errors).toEqual([
        "sandboxes/_snapshots/: 2 fichier(s) d'instantanés non restaurés (un compte par service)",
      ]);
      expect(lots).toEqual([[1, ["projet/f"]]]);
      expect(readFileSync(join(R, "memoire", "alice", "memory", "USER.md"), "utf8")).toBe("mémoire");
      expect(readFileSync(join(R, "memoire", "_x", "memory", "USER.md"), "utf8")).toBe("tiret bas");
      expect(statSync(join(R, "memoire", "alice", "memory", "USER.md")).mode & 0o777).toBe(0o660);
      expect([existsSync(join(R, "sb")), existsSync(join(R, "memoire", ".supprime-3-1"))]).toEqual([
        false,
        false,
      ]);
    } finally {
      brancherTravail(null);
      vi.unstubAllEnvs();
    }
  });
});

describe("sous la racine sans suivre de lien", () => {
  it("écriture : lien sur le chemin refusé, lien final remplacé par un fichier, temporaire nettoyé ; parcours : lien vers un dossier écarté", () => {
    mkdirSync(join(R, "sb", "a"), { recursive: true });
    mkdirSync(join(R, "ailleurs"));
    symlinkSync(join(R, "ailleurs"), join(R, "sb", "a", "lien"));
    expect(() => ecrireSous(join(R, "sb"), "a/lien/x", Buffer.from("x"))).toThrow(ErreurCheminBac);
    expect(readdirSync(join(R, "ailleurs"))).toEqual([]);
    expect(() => ecrireSous(join(R, "sb"), "../x", Buffer.from("x"))).toThrow("'..' component refused");
    ecrireSous(join(R, "sb"), "a/neuf/f.txt", Buffer.from("f"), { modeFichier: 0o640 });
    expect(readdirSync(join(R, "sb", "a", "neuf"))).toEqual(["f.txt"]);
    const vus = [...parcourirSous(join(R, "sb"))].map((d) => [d.relDir, d.dossiers, d.fichiers]);
    expect(vus).toEqual([
      ["", ["a"], []],
      ["a", ["neuf"], []],
      ["a/neuf", [], ["f.txt"]],
    ]);
  });
});

describe("archives sur disque", () => {
  it("source en échec : membre partiel fermé comme par __exit__, archive lisible, erreur remontée", async () => {
    const p = join(R, "z.zip");
    writeFileSync(p, "");
    chmodSync(p, 0o600);
    const zip = await EcrivainZip.ouvrir(p);
    async function* panne(): AsyncGenerator<Buffer> {
      yield Buffer.from("début");
      throw Object.assign(new Error("EIO: i/o error, read"), { code: "EIO" });
    }
    await expect(zip.ajouterFlux({ nom: "a.txt", dateHeure: DATE }, panne())).rejects.toThrow("EIO");
    await zip.ecrireTexte("b.txt", "b", DATE);
    await zip.fermer();
    const zf = await LecteurZip.ouvrir(p);
    expect([zf.noms(), (await zf.lireNom("a.txt")).toString(), zf.membres[0]?.attributsExternes]).toEqual([
      ["a.txt", "b.txt"],
      "début",
      0o600 << 16,
    ]);
    await zf.fermer();
  });
});

describe("config.json illisible", () => {
  it("jamais réécrit par une configuration vide : enregistrement refusé (E36), lecture par défaut, bascule refusée", async () => {
    writeFileSync(join(R, "config.json"), '{"llm": {"temperature": 1.0}, cassé');
    await expect(
      saveRemoteConfig({ enabled: true, connector: "mounted", dest_path: R }),
    ).rejects.toMatchObject({
      statusCode: 500,
      message: CONFIG_ILLISIBLE,
    });
    expect(readFileSync(join(R, "config.json"), "utf8")).toBe('{"llm": {"temperature": 1.0}, cassé');
    expect(getRemoteConfig()["connector"]).toBe("sftp");
    expect(
      startJob("sqlite", { backend: "sqlite" } as Cible & Dict, {
        journal: journalMuet,
        recharger: () => undefined,
      }),
    ).toEqual({
      ok: false,
      error: CONFIG_ILLISIBLE,
    });
  });
});

describe("envoi distant : clé SSH lisible par son groupe (comptes séparés)", () => {
  let journal = "";

  beforeEach(() => {
    const bin = join(R, "bin");
    mkdirSync(bin);
    journal = join(R, "ssh.log");
    const faux =
      '#!/bin/sh\ncle=""; prec=""\nfor a in "$@"; do [ "$prec" = "-i" ] && cle="$a"; prec="$a"; done\n' +
      'printf \'%s %s\\n\' "$cle" "$(stat -c %a "$cle")" >> "$FAUX_SSH_JOURNAL"\nexit "${FAUX_SSH_CODE:-0}"\n';
    for (const nom of ["ssh", "scp"]) {
      writeFileSync(join(bin, nom), faux);
      chmodSync(join(bin, nom), 0o755);
    }
    vi.stubEnv("PATH", `${bin}:${process.env["PATH"] ?? ""}`);
    vi.stubEnv("FAUX_SSH_JOURNAL", journal);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const vus = (): string[][] =>
    readFileSync(journal, "utf8")
      .trim()
      .split("\n")
      .map((l) => l.split(" "));

  it("clé 0640 : copie 0600 dans un dossier privé du temporaire passée à -i, retirée après l'appel (échec compris) ; clé 0600 : passée telle quelle", async () => {
    await saveRemoteConfig({
      enabled: true,
      connector: "sftp",
      host: "sauvegardes.example",
      user: "u",
      remote_path: "/srv/b",
    });
    const cle = join(R, "user_db", ".backup_ssh_key");
    writeFileSync(cle, "CLE\n");
    chmodSync(cle, 0o640);
    expect(await runTest()).toEqual({ ok: true, error: "" });
    vi.stubEnv("FAUX_SSH_CODE", "1");
    expect((await runTest())["ok"]).toBe(false);
    vi.stubEnv("FAUX_SSH_CODE", "0");
    expect((await runSend(base, "mcp"))["ok"]).toBe(true);
    const copies = vus();
    expect(copies).toHaveLength(3);
    for (const [chemin, droits] of copies) {
      expect(chemin).not.toBe(cle);
      expect(chemin?.startsWith(tmpdir())).toBe(true);
      expect(droits).toBe("600");
      expect(existsSync(join(chemin ?? "", ".."))).toBe(false);
    }
    expect(statSync(cle).mode & 0o777).toBe(0o640);
    chmodSync(cle, 0o600);
    await runTest();
    expect(vus().at(-1)).toEqual([cle, "600"]);
  });

  it("ELPIS_GROUPE_CLE : clé, mot de passe rsync (0640) et known_hosts (0660) neufs au groupe de clé ; existants à ce compte : droits gardés dans la limite de 0640, groupe de clé ; liens plantés jamais suivis ; sans lui : 0600 comme avant", async () => {
    const principal = process.getgid?.() ?? 0;
    const groupe = (process.getgroups?.() ?? []).find((g) => g !== principal) ?? principal;
    const cle = join(R, "user_db", ".backup_ssh_key");
    const mdp = join(R, "user_db", ".backup_rsync_password");
    const connus = join(R, "user_db", ".backup_known_hosts");
    const etat = (p: string): [number, number] => [statSync(p).mode & 0o7777, statSync(p).gid];
    storeSshKey("CLE-0", cle);
    expect(etat(cle)).toEqual([0o600, principal]);
    rmSync(cle);
    vi.stubEnv("ELPIS_GROUPE_CLE", String(groupe));
    storeSshKey("CLE-1", cle);
    expect(storeRsyncPassword("mdp-1")).toBe(true);
    expect([etat(cle), etat(mdp)]).toEqual([
      [0o640, groupe],
      [0o640, groupe],
    ]);
    chmodSync(cle, 0o600);
    chownSync(cle, -1, principal);
    storeSshKey("CLE-2", cle);
    expect([etat(cle), readFileSync(cle, "utf8")]).toEqual([[0o600, groupe], "CLE-2\n"]);
    chmodSync(cle, 0o664);
    storeSshKey("CLE-3", cle);
    expect(etat(cle)).toEqual([0o640, groupe]);
    const ailleurs = join(R, "ailleurs");
    writeFileSync(ailleurs, "intact");
    symlinkSync(ailleurs, `${mdp}.tmp`);
    rmSync(mdp);
    symlinkSync(ailleurs, mdp);
    expect(storeRsyncPassword("mdp-2")).toBe(true);
    expect([lstatSync(mdp).isFile(), etat(mdp), readFileSync(mdp, "utf8")]).toEqual([
      true,
      [0o640, groupe],
      "mdp-2\n",
    ]);
    expect(readFileSync(ailleurs, "utf8")).toBe("intact");
    rmSync(`${mdp}.tmp`);
    rmSync(ailleurs);
    await saveRemoteConfig({
      enabled: true,
      connector: "sftp",
      host: "sauvegardes.example",
      user: "u",
      remote_path: "/srv/b",
    });
    await runTest();
    expect([etat(connus), readFileSync(connus, "utf8")]).toEqual([[0o660, groupe], ""]);
    writeFileSync(connus, "hote cle\n");
    chmodSync(connus, 0o640);
    await runTest();
    expect([etat(connus), readFileSync(connus, "utf8")]).toEqual([[0o640, groupe], "hote cle\n"]);
  });
});

describe("envoi distant : verrou et planificateur", () => {
  it("un envoi à la fois entre les process : le second répond « déjà en cours »", async () => {
    await saveRemoteConfig({ enabled: true, connector: "mounted", dest_path: join(R, "user_db") });
    const autre = new VerrouFichier(sendLockPath(), { battement: true });
    expect(await autre.essayer()).toBe(true);
    try {
      expect(await runSend(base, "mcp")).toEqual({ ok: false, error: "Un envoi est déjà en cours." });
    } finally {
      await autre.rendre();
    }
  });

  it("planificateur : rien sans la main, un envoi dû puis plus rien avant l'échéance suivante", async () => {
    let maintenant = 1_800_000_000;
    reglerSauvegardeDistantePourTests({ horloge: () => maintenant });
    const dest = join(R, "dest");
    mkdirSync(dest);
    await saveRemoteConfig({
      enabled: true,
      connector: "mounted",
      dest_path: dest,
      scope: "mcp",
      schedule_enabled: true,
      schedule_every: 2,
      schedule_unit: "hours",
    });
    const attendre = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
    let meneur = false;
    const arret = new AbortController();
    const fin = boucleSauvegarde({
      base,
      journal: journalMuet,
      arret: arret.signal,
      tickMs: 5,
      leader: () => meneur,
    });
    await attendre(40);
    expect(readdirSync(dest)).toEqual([]);
    meneur = true;
    for (let n = 0; n < 200 && readdirSync(dest).length === 0; n++) await attendre(10);
    const deposes = readdirSync(dest);
    expect(deposes).toEqual([expect.stringMatching(/^backup_mcp_[0-9]+\.zip$/u)]);
    maintenant += 3600;
    await attendre(40);
    expect(readdirSync(dest)).toEqual(deposes);
    arret.abort();
    await fin;
    const dernier = JSON.parse(readFileSync(join(R, "user_db", ".backup_last_send.json"), "utf8")) as Dict;
    expect(dernier).toMatchObject({ ok: true, trigger: "schedule", at: 1_800_000_000 });
  });
  it("archive impossible : échec enregistré, pas de nouvel essai avant le délai de reprise", async () => {
    const maintenant = 1_800_000_000;
    reglerSauvegardeDistantePourTests({ horloge: () => maintenant });
    const dest = join(R, "dest");
    mkdirSync(dest);
    writeFileSync(join(R, "user_db", "ancien.txt"), "x");
    utimesSync(join(R, "user_db", "ancien.txt"), 100, 100);
    await saveRemoteConfig({
      enabled: true,
      connector: "mounted",
      dest_path: dest,
      scope: "db",
      schedule_enabled: true,
      schedule_every: 1,
      schedule_unit: "days",
    });
    expect(await runSend(base, null, { trigger: "schedule" })).toEqual({
      ok: false,
      error: "ZIP does not support timestamps before 1980",
    });
    const dernier = JSON.parse(readFileSync(join(R, "user_db", ".backup_last_send.json"), "utf8")) as Dict;
    expect(dernier).toMatchObject({ ok: false, trigger: "schedule", at: maintenant });
    expect(dueNow(maintenant + 60)).toBe(false);
    expect(readdirSync(dest)).toEqual([]);
  });

  it("dernier envoi hors de config.json : l'ancienne valeur sert de repli jusqu'au premier envoi ; config.json n'est plus réécrit", async () => {
    const maintenant = 1_800_000_000;
    reglerSauvegardeDistantePourTests({ horloge: () => maintenant });
    await saveRemoteConfig({ enabled: true, connector: "mounted", dest_path: join(R, "dest"), scope: "db" });
    const cfg = JSON.parse(readFileSync(join(R, "config.json"), "utf8")) as { backup: { remote: Dict } };
    cfg.backup.remote["last_send"] = {
      at: 1000,
      ok: true,
      ok_at: 1000,
      trigger: "schedule",
      filename: "a.zip",
      error: "",
    };
    writeFileSync(join(R, "config.json"), JSON.stringify(cfg, null, 2));
    invalidateConfigCache();
    const vu = (): Dict => JSON.parse(JSON.stringify(getRemoteConfig()["last_send"])) as Dict;
    expect(vu()).toMatchObject({ at: 1000, ok: true, filename: "a.zip" });
    const avant = readFileSync(join(R, "config.json"), "utf8");
    await recordLastSend(false, "", "panne", "schedule");
    expect(readFileSync(join(R, "config.json"), "utf8")).toBe(avant);
    expect(vu()).toMatchObject({ at: maintenant, ok: false, ok_at: 1000, error: "panne" });
    expect(statSync(join(R, "user_db", ".backup_last_send.json")).mode & 0o777).toBe(0o600);
    vi.stubEnv("ELPIS_GROUPE_DONNEES", String(process.getgid?.() ?? 0));
    try {
      await recordLastSend(true, "b.zip", "", "manual");
      expect(statSync(join(R, "user_db", ".backup_last_send.json")).mode & 0o777).toBe(0o660);
    } finally {
      vi.unstubAllEnvs();
    }
    expect(vu()).toMatchObject({ ok: true, ok_at: maintenant, filename: "b.zip", trigger: "manual" });
  });
});

describe.skipIf(!PG_DE_TEST)("PostgreSQL : instantané de la base active", () => {
  it("base active sur un serveur : db/app.db est un fichier SQLite autonome produit par le transfert", async () => {
    const pg = await creerBasePg();
    try {
      const b = ouvrirBase({ ...pg, backend: "postgres" });
      await initialiserBase(b);
      await b.run(
        "INSERT INTO users(id, username, pass_salt, pass_hash, created_at, is_admin) VALUES (3,'pg','s','h',0,1)",
      );
      await b.fermer();
      savePassword(pg.password);
      const retour = surchargerConfig({
        DB_BACKEND: "postgres",
        DB_HOST: pg.host,
        DB_PORT: pg.port,
        DB_NAME: pg.name,
        DB_USER: pg.user,
        DB_TLS: "off",
        DB_TIMEOUT: 20,
      });
      try {
        const { chemin, nom } = await makeBackupZip(base, "db", {
          dossier: R,
          maintenant: () => 1_800_000_000,
        });
        expect(nom).toBe("backup_db_1800000000.zip");
        const zf = await LecteurZip.ouvrir(chemin);
        const p = join(R, "lu.db");
        writeFileSync(p, await zf.lireNom("db/app.db"));
        await zf.fermer();
        rmSync(chemin);
        const db = new Database(p, { readonly: true });
        expect([
          db.prepare("SELECT id, username FROM users").raw().all(),
          db.pragma("journal_mode", { simple: true }),
        ]).toEqual([[[3, "pg"]], "delete"]);
        db.close();
      } finally {
        retour();
      }
    } finally {
      await supprimerBasePg(pg.name);
    }
  }, 60_000);
});
