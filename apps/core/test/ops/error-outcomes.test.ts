// SPDX-License-Identifier: MIT
/** apps/core/test/ops/error-outcomes.test.ts — what an administrator gets from the backup, restore and database-switch refusals that are raised as errors: the message and the way it leaves the function, never the error class. */
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { surchargerConfig, invalidateConfigCache } from "@elpis/config";
import { initialiserBase, ouvrirBase } from "@elpis/db";
import type { Base } from "@elpis/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ecrireZip } from "@elpis/common";

import { writeDatabaseConfig } from "../../src/ops/bascule";
import { restoreFromZip } from "../../src/ops/restauration";
import { makeBackupZip } from "../../src/ops/sauvegarde";
import {
  rsyncPasswordPath,
  runTest,
  saveRemoteConfig,
  storeRsyncPassword,
  storeSshKey,
} from "../../src/ops/sauvegarde-distante";

let root: string;
let base: Base;
let restore: () => void;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "elpis-error-outcomes-"));
  mkdirSync(join(root, "user_db"));
  writeFileSync(join(root, "config.json"), "{}");
  restore = surchargerConfig({
    CONFIG_JSON_PATH: join(root, "config.json"),
    DB_PATH: join(root, "user_db", "app.db"),
    DB_BACKEND: "sqlite",
    PROJECT_ROOT: root,
    SANDBOX_DIR: join(root, "sb"),
    MCP_SERVERS_DIR: join(root, "mcp"),
    SKINS_DIR: join(root, "skins"),
    USER_SKILLS_DIR: join(root, "skills"),
  });
  invalidateConfigCache();
  base = ouvrirBase({ backend: "sqlite", path: join(root, "user_db", "app.db") });
  await initialiserBase(base);
});

afterEach(async () => {
  await base.fermer();
  restore();
  invalidateConfigCache();
  rmSync(root, { recursive: true, force: true });
});

describe("secrets of the remote backup", () => {
  it("a password holding a line break is refused with its French sentence, nothing written", () => {
    expect(() => storeRsyncPassword("a\nb")).toThrow("Le mot de passe ne peut pas contenir de saut de ligne");
    expect(() => storeRsyncPassword("a\rb")).toThrow("Le mot de passe ne peut pas contenir de saut de ligne");
    expect(readdirSync(join(root, "user_db")).filter((n) => n.startsWith(".backup_rsync"))).toEqual([]);
  });

  it("a lone surrogate in a password or a key is refused with the encoder's sentence, nothing written", () => {
    expect(() => storeRsyncPassword("pa\ud800ss")).toThrow(
      "lone surrogate '\\ud800' at position 2, not encodable as UTF-8",
    );
    expect(() => storeRsyncPassword("a\ud800\ud801")).toThrow(
      "lone surrogates at positions 1-2, not encodable as UTF-8",
    );
    expect(() => storeSshKey("-----BEGIN PRIVATE KEY-----\n\ud800", join(root, "cle"))).toThrow(
      "lone surrogate '\\ud800' at position 28, not encodable as UTF-8",
    );
    expect(readdirSync(join(root, "user_db")).filter((n) => n.startsWith(".backup_rsync"))).toEqual([]);
  });

  it("a stored rsync password that is not UTF-8 makes the connection test fail with the decoder's sentence", async () => {
    await saveRemoteConfig({
      enabled: true,
      connector: "rsync",
      host: "sauvegarde.lan",
      user: "elpis",
      remote_path: "/srv/sauvegardes",
    });
    writeFileSync(rsyncPasswordPath(), Buffer.from([0xff, 0xfe, 0x41]));
    await expect(runTest()).rejects.toThrow(`invalid UTF-8 in ${rsyncPasswordPath()}`);
  });
});

describe("database switch", () => {
  it("a stored generation that is not an integer refuses the switch and leaves config.json untouched", async () => {
    const text = '{"database": {"generation": "deux"}}';
    writeFileSync(join(root, "config.json"), text);
    invalidateConfigCache();
    await expect(writeDatabaseConfig({ backend: "sqlite" }, true)).rejects.toThrow(
      "database.generation is not an integer",
    );
    expect(readFileSync(join(root, "config.json"), "utf-8")).toBe(text);
  });

  it("the same stored generation refuses a staged (not switched) target after the target is written under `pending`", async () => {
    writeFileSync(join(root, "config.json"), '{"database": {"generation": "deux"}}');
    invalidateConfigCache();
    await expect(writeDatabaseConfig({ backend: "sqlite" }, false)).rejects.toThrow(
      "database.generation is not an integer",
    );
    expect(JSON.parse(readFileSync(join(root, "config.json"), "utf-8"))).toEqual({
      database: { generation: "deux", pending: { backend: "sqlite" } },
    });
  });

  it("an integer, integer text or an absent generation is read and incremented", async () => {
    writeFileSync(join(root, "config.json"), '{"database": {"generation": "4"}}');
    invalidateConfigCache();
    expect(await writeDatabaseConfig({ backend: "sqlite" }, true)).toBe(5);
    writeFileSync(join(root, "config.json"), "{}");
    invalidateConfigCache();
    expect(await writeDatabaseConfig({ backend: "sqlite" }, true)).toBe(1);
  });
});

describe("backup of a file with an impossible date", () => {
  it("a modification time beyond what a calendar holds fails the backup with the platform's sentence, no archive left", async () => {
    const file = join(root, "user_db", "far.txt");
    writeFileSync(file, "x");
    utimesSync(file, 1e13, 1e13);
    const folder = join(root, "archives");
    mkdirSync(folder);
    await expect(makeBackupZip(base, "db", { dossier: folder })).rejects.toThrow(
      "timestamp out of range for platform time_t",
    );
    expect(readdirSync(folder)).toEqual([]);
  });
});

describe("restore of entries whose names hold a NUL or a lone surrogate", () => {
  it("a NUL cuts the name and a lone surrogate becomes U+FFFD at read: every entry is restored, nothing is refused", async () => {
    const entry = (
      nom: string,
      d: string,
    ): {
      nom: string;
      donnees: Buffer;
      dateHeure: [number, number, number, number, number, number];
      attributsExternes: number;
    } => ({
      nom,
      donnees: Buffer.from(d),
      dateHeure: [2020, 1, 1, 0, 0, 0],
      attributsExternes: 0o600 << 16,
    });
    const z = join(root, "r.zip");
    writeFileSync(
      z,
      ecrireZip([entry("user_db/a\0b", "x"), entry("user_db/c\ud800d", "y"), entry("user_db/bon.txt", "z")]),
    );
    const r = await restoreFromZip(
      z,
      "db",
      {
        dbPath: join(root, "user_db", "app.db"),
        userDbDir: join(root, "user_db"),
        sandboxDir: join(root, "sb"),
        memoryDir: join(root, "memoire"),
        globalSkillsDir: join(root, "user_db", "global_skills"),
        mcpDir: join(root, "mcp"),
        skinsDir: join(root, "skins"),
        skillsDir: join(root, "skills"),
      },
      base,
    );
    expect([r.restored, r.errors]).toEqual([["user_db/a", "user_db/c\ufffdd", "user_db/bon.txt"], []]);
    expect(
      readdirSync(join(root, "user_db"))
        .filter((n) => n !== "app.db" && !n.startsWith("app.db-"))
        .sort(),
    ).toEqual(["a", "bon.txt", "c\ufffdd"]);
  });
});

/** A database-only restore of a fresh SQLite copy, with config.json holding `config`. */
async function restoreDatabaseOnly(config: string) {
  writeFileSync(join(root, "config.json"), config);
  invalidateConfigCache();
  const p = join(root, "elpis-copie.db");
  const copie = ouvrirBase({ backend: "sqlite", path: p });
  await initialiserBase(copie);
  await copie.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  await copie.fermer();
  const z = join(root, "r2.zip");
  writeFileSync(
    z,
    ecrireZip([
      {
        nom: "db/app.db",
        donnees: readFileSync(p),
        dateHeure: [2020, 1, 1, 0, 0, 0],
        attributsExternes: (0o600 << 16) >>> 0,
      },
    ]),
  );
  return restoreFromZip(
    z,
    "db",
    {
      dbPath: join(root, "user_db", "app.db"),
      userDbDir: join(root, "user_db"),
      sandboxDir: join(root, "sb"),
      memoryDir: join(root, "memoire"),
      globalSkillsDir: join(root, "user_db", "global_skills"),
      mcpDir: join(root, "mcp"),
      skinsDir: join(root, "skins"),
      skillsDir: join(root, "skills"),
    },
    base,
  );
}

describe("restore while config.json does not parse", () => {
  it.each([
    ["truncated", '{"security": {"session": '],
    ["holding a bare NaN", '{"security": {"session": {"global_min_ts": NaN}}}'],
  ])("%s: the session cut fails and the restore with it, config.json left as it was", async (_form, text) => {
    await expect(restoreDatabaseOnly(text)).rejects.toThrow(SyntaxError);
    expect(readFileSync(join(root, "config.json"), "utf-8")).toBe(text);
  });
});

describe("restore while config.json holds an escaped lone surrogate", () => {
  it("the database is restored and the sessions are cut, the surrogate written back escaped", async () => {
    const r = await restoreDatabaseOnly('{"note": "\\ud800"}');
    expect([r.restored, r.errors, r.dbReplaced]).toEqual([["db/app.db"], [], true]);
    const written = readFileSync(join(root, "config.json"), "utf-8");
    expect(written.startsWith('{\n  "note": "\\ud800",\n  "security": {\n')).toBe(true);
    expect(
      (JSON.parse(written) as { security: { session: { global_min_ts: unknown } } }).security.session
        .global_min_ts,
    ).toEqual(expect.any(Number));
  });
});
