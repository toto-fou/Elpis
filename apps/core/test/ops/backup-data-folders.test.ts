// SPDX-License-Identifier: MIT
/** apps/core/test/ops/backup-data-folders.test.ts — accounts' memory, instance skills and the keys beside the database are in the archive wherever the instance keeps them; the browser relay authority and the files of the machine never are. */
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { ecrireZip } from "@elpis/common";
import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { initialiserBase, ouvrirBase } from "@elpis/db";
import { configurerCoffre } from "@elpis/security";
import type { Base } from "@elpis/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { instanceFolders, restoreFromZip } from "../../src/ops/restore";
import { makeBackupZip } from "../../src/ops/backup";
import type { BackupScope } from "../../src/ops/backup";
import { LecteurZip } from "../../src/ops/zip-disque";

let root: string;
let base: Base;
let restores: (() => void)[];

function write(rel: string, text: string): string {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
}

async function archive(scope: BackupScope = "db"): Promise<{ name: string; texts: Record<string, string> }> {
  const { file: chemin, name: nom } = await makeBackupZip(base, scope, { folder: root });
  const zip = await LecteurZip.ouvrir(chemin);
  try {
    const texts: Record<string, string> = {};
    for (const n of zip.noms()) if (!n.startsWith("db/")) texts[n] = (await zip.lireNom(n)).toString();
    return { name: nom, texts };
  } finally {
    await zip.fermer();
    rmSync(chemin);
  }
}

/** An archive holding these entries, as written by an earlier backup. */
function incoming(entries: Record<string, string>): string {
  const zip = join(root, "in.zip");
  const members = Object.entries(entries).map(([nom, text]) => ({
    nom,
    donnees: Buffer.from(text),
    dateHeure: [2020, 1, 1, 0, 0, 0] as [number, number, number, number, number, number],
    attributsExternes: 0o600 << 16,
  }));
  writeFileSync(zip, ecrireZip(members));
  return zip;
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "elpis-backup-folders-"));
  mkdirSync(join(root, "user_db"));
  write("config.json", "{}");
  restores = [
    surchargerConfig({
      CONFIG_JSON_PATH: join(root, "config.json"),
      DB_PATH: join(root, "user_db", "app.db"),
      DB_BACKEND: "sqlite",
      DATA_DIR: root,
      SANDBOX_DIR: join(root, "sb"),
      MEMORY_DIR: join(root, "user_db", "memoire"),
      SKILLS_DIR: join(root, "user_db", "global_skills"),
      SKINS_DIR: join(root, "skins"),
      USER_SKILLS_DIR: join(root, "skills"),
    }),
  ];
  invalidateConfigCache();
  base = ouvrirBase({ backend: "sqlite", path: join(root, "user_db", "app.db") });
  await initialiserBase(base);
});

afterEach(async () => {
  await base.fermer();
  for (const restore of restores.toReversed()) restore();
  invalidateConfigCache();
  rmSync(root, { recursive: true, force: true });
});

describe("accounts' memory and instance skills", () => {
  const CONTENT = {
    "user_db/memoire/alice/memory/MEMORY.md": "likes tea",
    "user_db/global_skills/report/SKILL.md": "skill",
  };

  it("in their default folders: archived under user_db/, once", async () => {
    write("user_db/memoire/alice/memory/MEMORY.md", "likes tea");
    write("user_db/global_skills/report/SKILL.md", "skill");
    expect(await archive()).toEqual({ name: expect.not.stringContaining("_incomplet"), texts: CONTENT });
  });

  it.each([
    ["outside user_db", "elsewhere/memory", "elsewhere/library"],
    ["under another name in user_db", "user_db/mem", "user_db/lib"],
  ])("moved %s: archived under the same names", async (_case, memory, skills) => {
    restores.push(surchargerConfig({ MEMORY_DIR: join(root, memory), SKILLS_DIR: join(root, skills) }));
    write(`${memory}/alice/memory/MEMORY.md`, "likes tea");
    write(`${skills}/report/SKILL.md`, "skill");
    expect(await archive()).toEqual({ name: expect.not.stringContaining("_incomplet"), texts: CONTENT });
  });

  it("a former folder left in user_db never mixes with the one in use: left out, and listed", async () => {
    restores.push(surchargerConfig({ MEMORY_DIR: join(root, "elsewhere", "memory") }));
    write("elsewhere/memory/alice/memory/MEMORY.md", "likes tea");
    const former = dirname(dirname(dirname(write("user_db/memoire/alice/memory/MEMORY.md", "old"))));
    const { texts } = await archive();
    expect(texts["user_db/memoire/alice/memory/MEMORY.md"]).toBe("likes tea");
    expect(texts["backup-warnings.txt"]).toContain(`${former} — `);
  });

  it.each([
    ["before the settings load, which resolve it", "victim"],
    ["while the console runs", "user_db/memoire"],
  ])(
    "a link set in place of the folder %s: never followed, the archive is incomplete",
    async (_case, dir) => {
      write("victim/alice/memory/secret.txt", "secret");
      symlinkSync(join(root, "victim"), join(root, "user_db", "memoire"));
      restores.push(surchargerConfig({ MEMORY_DIR: join(root, dir) }));
      const { name, texts } = await archive();
      expect(name).toContain("_incomplet");
      expect(Object.keys(texts)).toEqual(["backup-warnings.txt"]);
      expect(texts["backup-warnings.txt"]).toContain(`${join(root, "user_db", "memoire")} — lien symbolique`);
    },
  );

  it("a memory folder shared with the sandboxes: the accounts' memory alone", async () => {
    restores.push(surchargerConfig({ MEMORY_DIR: join(root, "sb") }));
    write("sb/alice/memory/MEMORY.md", "likes tea");
    write("sb/alice/work/project/big.bin", "data");
    write("sb/alice/.work-modes-v1", "marker");
    write("sb/notes.txt", "other");
    expect((await archive()).texts).toEqual({ "user_db/memoire/alice/memory/MEMORY.md": "likes tea" });
  });

  it.skipIf(process.getuid?.() === 0)("unreadable outside user_db: the archive is incomplete", async () => {
    restores.push(surchargerConfig({ MEMORY_DIR: join(root, "elsewhere") }));
    const file = write("elsewhere/alice/memory/MEMORY.md", "likes tea");
    chmodSync(file, 0o000);
    const { name, texts } = await archive();
    expect(name).toContain("_incomplet");
    expect(texts["backup-warnings.txt"]).toContain(file);
  });

  it("restored where the instance keeps them", async () => {
    restores.push(
      surchargerConfig({ MEMORY_DIR: join(root, "new", "memory"), SKILLS_DIR: join(root, "new", "library") }),
    );
    expect((await restoreFromZip(incoming(CONTENT), "db", instanceFolders(), base)).errors).toEqual([]);
    expect(readFileSync(join(root, "new/memory/alice/memory/MEMORY.md"), "utf8")).toBe("likes tea");
    expect(readFileSync(join(root, "new/library/report/SKILL.md"), "utf8")).toBe("skill");
    expect(existsSync(join(root, "user_db", "global_skills"))).toBe(false);
  });
});

describe("one account per service", () => {
  it("restored data stays open to the services, a file at the root of user_db/ stays private", async () => {
    vi.stubEnv("ELPIS_GROUPE_DONNEES", String(process.getgid?.() ?? 0));
    try {
      chmodSync(write("user_db/memoire/alice/memory/.journal.jsonl", "in use"), 0o640);
      const entries = {
        "user_db/memoire/alice/memory/.journal.jsonl": "{}",
        "user_db/avatars/1.png": "png",
        "user_db/global_skills/report/SKILL.md": "skill",
        "user_db/notes.txt": "notes",
      };
      expect((await restoreFromZip(incoming(entries), "db", instanceFolders(), base)).errors).toEqual([]);
      const modes = Object.keys(entries).map((f) => (statSync(join(root, f)).mode & 0o777).toString(8));
      expect(modes).toEqual(["660", "660", "660", "600"]);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("files of the machine", () => {
  const MACHINE = [
    ".session_secret",
    ".local_mcp_token",
    ".tool_categories_cache.json",
    ".backup_ssh_key",
    ".backup_known_hosts",
    ".init_db.lock",
    ".vault.key.lock.rendu",
  ];

  it("neither archived nor restored, whatever the member's spelling", async () => {
    for (const n of MACHINE) write(`user_db/${n}`, `live ${n}`);
    const { texts } = await archive();
    expect(Object.keys(texts).filter((n) => MACHINE.some((m) => n.endsWith(m)))).toEqual([]);
    const zip = incoming({
      "user_db/.session_secret": "a",
      "user_db/./.local_mcp_token": "b",
      "user_db/avatars/../.tool_categories_cache.json": "c",
      [`user_db/${root}/user_db/.backup_ssh_key`]: "d",
      "user_db/.backup_known_hosts": "e",
      "user_db/./.init_db.lock": "f",
      "user_db/.vault.key.lock.rendu": "g",
    });
    const { restored, errors } = await restoreFromZip(zip, "db", instanceFolders(), base);
    expect({ restored, errors }).toEqual({ restored: [], errors: [] });
    expect(MACHINE.map((n) => readFileSync(join(root, "user_db", n), "utf8"))).toEqual(
      MACHINE.map((n) => `live ${n}`),
    );
  });
});

describe("keys at the root of user_db/", () => {
  it.each([
    ["with a dot", () => "user_db/./.encryption_key"],
    ["through a folder", () => "user_db/avatars/../.encryption_key"],
    ["as an absolute path", () => `user_db/${root}/user_db/.encryption_key`],
  ])("one account, entry written %s: private whatever the spelling", async (_case, entry) => {
    mkdirSync(join(root, "user_db", "avatars"));
    const zip = incoming({ [entry()]: "secret" });
    expect((await restoreFromZip(zip, "db", instanceFolders(), base)).errors).toEqual([]);
    expect((statSync(join(root, "user_db", ".encryption_key")).mode & 0o777).toString(8)).toBe("600");
  });

  it("one account per service: the console never writes a key; the one in service is restored as it is, another is told", async () => {
    const told = (k: string): string =>
      `user_db/${k} : clé différente de celle en service, non restaurée (un compte par service : la console ne change pas les clés, voir docs/operations/backup.md)`;
    const vault = randomBytes(32).toString("hex");
    vi.stubEnv("ELPIS_GROUPE_DONNEES", String(process.getgid?.() ?? 0));
    vi.stubEnv("APP_ENCRYPTION_KEY_PATH", write("credentials/encryption.key", "encryption"));
    configurerCoffre({
      fichier: write("credentials/vault.key", `${vault}\n`),
      repli: join(root, "user_db", ".vault.key"),
    });
    write("user_db/.encryption_key", "former");
    try {
      const same = {
        "user_db/./.vault.key": vault,
        [`user_db/${root}/user_db/.encryption_key`]: "encryption",
      };
      const kept = await restoreFromZip(incoming(same), "db", instanceFolders(), base);
      expect([kept.restored, kept.errors]).toEqual([Object.keys(same), []]);
      const zip = incoming({
        "user_db/.vault.key": randomBytes(32).toString("hex"),
        "user_db/.encryption_key": "former",
      });
      const other = await restoreFromZip(zip, "db", instanceFolders(), base);
      expect([other.restored, other.errors]).toEqual([[], [told(".vault.key"), told(".encryption_key")]]);
      expect(existsSync(join(root, "user_db", ".vault.key"))).toBe(false);
      expect(readFileSync(join(root, "user_db", ".encryption_key"), "utf8")).toBe("former");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("keys beside the database", () => {
  const KEYS = [".vault.key", ".encryption_key"];

  it("in user_db/ with the database: archived once each, as user_db/<key>", async () => {
    for (const k of KEYS) write(`user_db/${k}`, k);
    const { file } = await makeBackupZip(base, "db", { folder: root });
    const zip = await LecteurZip.ouvrir(file);
    try {
      expect(
        zip
          .noms()
          .filter((n) => KEYS.some((k) => n.endsWith(k)))
          .toSorted(),
      ).toEqual(KEYS.map((k) => `user_db/${k}`).toSorted());
    } finally {
      await zip.fermer();
    }
  });

  it("database path holding `..` after a link: each key archived from where the services read it", async () => {
    mkdirSync(join(root, "x", "db"), { recursive: true });
    mkdirSync(join(root, "y", "a"), { recursive: true });
    symlinkSync(join(root, "y", "a"), join(root, "x", "link"));
    restores.push(surchargerConfig({ DB_PATH: `${root}/x/link/../db/app.db` }));
    write("x/db/.vault.key", "vault");
    write("y/db/.encryption_key", "encryption");
    const { texts } = await archive();
    expect(KEYS.map((k) => texts[`user_db/${k}`])).toEqual(["vault", "encryption"]);
  });

  describe("database outside user_db/", () => {
    beforeEach(async () => {
      restores.push(surchargerConfig({ DB_PATH: join(root, "db", "app.db") }));
      invalidateConfigCache();
      mkdirSync(join(root, "db"));
      const outside = ouvrirBase({ backend: "sqlite", path: join(root, "db", "app.db") });
      await initialiserBase(outside);
      await outside.fermer();
    });

    it("archived from the database's folder; a former key left in user_db/ is listed, not archived", async () => {
      for (const k of KEYS) write(`db/${k}`, `live ${k}`);
      write("user_db/.encryption_key", "former");
      const { name, texts } = await archive();
      expect(name).not.toContain("_incomplet");
      expect(KEYS.map((k) => texts[`user_db/${k}`])).toEqual(KEYS.map((k) => `live ${k}`));
      expect(texts["backup-warnings.txt"]).toContain("/user_db/.encryption_key — ancienne clé");
    });

    it("restored beside the database, private, whatever the entry's spelling", async () => {
      const zip = incoming({
        "user_db/./.vault.key": "vault",
        [`user_db/${root}/user_db/.encryption_key`]: "encryption",
      });
      expect((await restoreFromZip(zip, "db", instanceFolders(), base)).errors).toEqual([]);
      expect(
        KEYS.map((k) => [
          readFileSync(join(root, "db", k), "utf8"),
          (statSync(join(root, "db", k)).mode & 0o777).toString(8),
        ]),
      ).toEqual([
        ["vault", "600"],
        ["encryption", "600"],
      ]);
      expect(KEYS.filter((k) => existsSync(join(root, "user_db", k)))).toEqual([]);
    });

    it("a key in use that the archive replaces with other bytes is kept beside it, and told", async () => {
      write("db/.encryption_key", "in use");
      write("db/.vault.key", "same");
      const zip = incoming({ "user_db/.encryption_key": "former", "user_db/.vault.key": "same" });
      const { errors } = await restoreFromZip(zip, "db", instanceFolders(), base);
      expect(
        [".encryption_key", ".encryption_key.before-restore", ".vault.key"].map((k) =>
          readFileSync(join(root, "db", k), "utf8"),
        ),
      ).toEqual(["former", "in use", "same"]);
      expect(existsSync(join(root, "db", ".vault.key.before-restore"))).toBe(false);
      expect(errors).toEqual([
        `${join(root, "db", ".encryption_key")} : clé remplacée par celle de l'archive, l'ancienne gardée dans ${join(root, "db", ".encryption_key")}.before-restore`,
      ]);
    });
  });
});

describe("browser relay authority", () => {
  it("never archived, nor a reason for an incomplete archive when its folder is closed to the console", async () => {
    write("user_db/browser-relay-ca/ca.key", "private");
    const folder = join(root, "user_db", "browser-relay-ca");
    if (process.getuid?.() !== 0) chmodSync(folder, 0o000);
    try {
      expect(await archive()).toEqual({ name: expect.not.stringContaining("_incomplet"), texts: {} });
    } finally {
      chmodSync(folder, 0o700);
    }
  });

  it("of an older archive: never restored over the one in use", async () => {
    write("user_db/browser-relay-ca/ca.key", "in use");
    const zip = incoming({ "user_db/browser-relay-ca/ca.key": "older" });
    expect(await restoreFromZip(zip, "db", instanceFolders(), base)).toMatchObject({
      restored: [],
      errors: [],
    });
    expect(readFileSync(join(root, "user_db/browser-relay-ca/ca.key"), "utf8")).toBe("in use");
  });
});
