// SPDX-License-Identifier: MIT
/** apps/core/test/ops/backup-walk-links.test.ts — what a backup archives from folders holding links (to a file, to a folder, dead, looping) and from a data folder that is itself a link, a file or absent; where `./elpis backup --dest` puts the archive. */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { initialiserBase, ouvrirBase } from "@elpis/db";
import type { Base } from "@elpis/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { runBackup } from "../../src/cli/backup";
import { makeBackupZip } from "../../src/ops/backup";
import type { BackupScope } from "../../src/ops/backup";
import { LecteurZip } from "../../src/ops/zip-disque";
import { journalMuet } from "../aides";

let R = "";
let base: Base;
let restoreConfig: () => void = () => undefined;

/** Name, members (`<name> <content>`, the database member by name only) and warnings of an archive of `scope`. */
async function backup(scope: BackupScope): Promise<{ name: string; members: string[]; warnings: string }> {
  const { file: chemin, name: nom } = await makeBackupZip(base, scope, {
    folder: join(R, "archives"),
    journal: journalMuet,
    now: () => 1_800_000_000,
  });
  const zf = await LecteurZip.ouvrir(chemin);
  try {
    const members: string[] = [];
    let warnings = "";
    for (const m of zf.membres) {
      const text = (await zf.lireNom(m.nom)).toString("utf8");
      if (m.nom === "backup-warnings.txt") warnings = text.replaceAll(R, "<R>");
      else members.push(m.nom.startsWith("db/") ? m.nom : `${m.nom} ${text}`);
    }
    return { name: nom, members: members.sort(), warnings };
  } finally {
    await zf.fermer();
    rmSync(chemin);
  }
}

/** What a full archive holds of the skins folder: its members and its warnings. */
async function skinsBackup(): Promise<{ members: string[]; warnings: string[] }> {
  const { members, warnings } = await backup("full");
  return {
    members: members.filter((m) => m.startsWith("user_skins/")),
    warnings: warnings.split("\n").filter((line) => line.startsWith("<R>/i/skins")),
  };
}

beforeEach(async () => {
  R = realpathSync.native(mkdtempSync(join(tmpdir(), "elpis-backup-links-")));
  mkdirSync(join(R, "archives"));
  mkdirSync(join(R, "outside"));
  writeFileSync(join(R, "outside", "target.txt"), "outside-content");
  const userDb = join(R, "i", "user_db");
  mkdirSync(userDb, { recursive: true });
  writeFileSync(join(userDb, "normal.txt"), "n");
  writeFileSync(join(userDb, ".db_password"), "pw");
  symlinkSync("loop", join(userDb, "loop"));
  symlinkSync(join(R, "outside", "absent.txt"), join(userDb, "dead"));
  symlinkSync(join(R, "outside", "target.txt"), join(userDb, "to-file"));
  symlinkSync(join(R, "outside"), join(userDb, "to-dir"));
  symlinkSync(".db_password", join(userDb, "password-alias"));
  const skins = join(R, "i", "skins");
  mkdirSync(join(skins, "light"), { recursive: true });
  writeFileSync(join(skins, "light", "skin.css"), "css");
  symlinkSync("loop", join(skins, "loop"));
  symlinkSync(join(R, "outside", "absent.txt"), join(skins, "dead"));
  symlinkSync(join(R, "outside", "target.txt"), join(skins, "to-file"));
  symlinkSync(join(R, "outside"), join(skins, "to-dir"));
  restoreConfig = surchargerConfig({
    CONFIG_JSON_PATH: join(R, "config.json"),
    DB_PATH: join(userDb, "app.db"),
    DB_BACKEND: "sqlite",
    PROJECT_ROOT: join(R, "i"),
    SANDBOX_DIR: join(R, "i", "sb"),
    SKINS_DIR: skins,
    USER_SKILLS_DIR: join(R, "i", "skills"),
  });
  invalidateConfigCache();
  base = ouvrirBase({ backend: "sqlite", path: join(userDb, "app.db") });
  await initialiserBase(base);
});

afterEach(async () => {
  await base.fermer();
  restoreConfig();
  invalidateConfigCache();
  rmSync(R, { recursive: true, force: true });
});

describe("backup: links in the walked folders", () => {
  it("user_db (links never followed): loop, dead link, link to a file, to a folder, to a host-only file", async () => {
    expect(await backup("db")).toEqual({
      name: "backup_db_1800000000.zip",
      members: ["db/app.db", "user_db/normal.txt n"],
      warnings:
        "Fichiers ignorés (illisibles depuis l'hôte) :\n<R>/i/user_db/to-file — lien symbolique, non suivi\n<R>/i/user_db/dead — fichier spécial ou lien mort\n<R>/i/user_db/loop — fichier spécial ou lien mort\n",
    });
  });

  it("skins folder (links followed): loop, dead link, link to a file, to a folder", async () => {
    expect(await skinsBackup()).toEqual({
      members: ["user_skins/light/skin.css css", "user_skins/to-file outside-content"],
      warnings: [
        "<R>/i/skins/dead — fichier spécial ou lien mort",
        "<R>/i/skins/loop — fichier spécial ou lien mort",
      ],
    });
  });

  it("skins folder itself a looping link, a dead link, a file, absent", async () => {
    const members: string[][] = [];
    for (const make of [
      (p: string) => symlinkSync(p, p),
      (p: string) => symlinkSync(join(R, "outside", "absent"), p),
      (p: string) => writeFileSync(p, "file"),
      () => undefined,
    ]) {
      const p = join(R, "i", "skins-odd");
      rmSync(p, { force: true });
      make(p);
      const undo = surchargerConfig({ SKINS_DIR: p });
      try {
        const got = await skinsBackup();
        expect(got.warnings).toEqual([]);
        members.push(got.members);
      } finally {
        undo();
      }
    }
    expect(members).toEqual([[], [], ["user_skins/skins-odd file"], []]);
  });
});

describe("./elpis backup --dest", () => {
  it("the folder as typed: `.`, doubled slashes, a trailing slash, `..`", async () => {
    const outcomes: string[] = [];
    for (const dest of [`${R}/d1/./x//`, `${R}/d2/../y/`, `${R}/d3`]) {
      let out = "";
      const code = await runBackup(["sandboxes", "--dest", dest], {
        base,
        recordAudit: () => undefined,
        outputs: { sortie: (t) => void (out += t), erreur: () => undefined },
      });
      outcomes.push(
        `${code} ${out
          .replaceAll(R, "<R>")
          .replace(/_\d+\.zip/u, "_<ts>.zip")
          .trim()}`,
      );
    }
    expect(outcomes).toEqual([
      "0 <R>/d1/x/backup_sandboxes_<ts>.zip",
      "0 <R>/y/backup_sandboxes_<ts>.zip",
      "0 <R>/d3/backup_sandboxes_<ts>.zip",
    ]);
  });
});
