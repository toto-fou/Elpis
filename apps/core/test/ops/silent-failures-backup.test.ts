// SPDX-License-Identifier: MIT
/** apps/core/test/ops/silent-failures-backup.test.ts — a backup never drops an unreadable folder without saying so. */
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { invalidateConfigCache, overrideConfig } from "@elpis/config";
import { initDb, ouvrirBase } from "@elpis/db";
import type { Base } from "@elpis/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Journal } from "../../src/journal";
import { makeBackupZip } from "../../src/ops/backup";
import { LecteurZip } from "../../src/ops/zip-disque";

let R: string;
let base: Base;
let restaurer: () => void;

beforeEach(async () => {
  R = mkdtempSync(join(tmpdir(), "elpis-silent-backup-"));
  mkdirSync(join(R, "user_db"));
  writeFileSync(join(R, "config.json"), "{}");
  restaurer = overrideConfig({
    CONFIG_JSON_PATH: join(R, "config.json"),
    DB_PATH: join(R, "user_db", "app.db"),
    DB_BACKEND: "sqlite",
    DATA_DIR: R,
    SANDBOX_DIR: join(R, "sb"),
    SKINS_DIR: join(R, "skins"),
    USER_SKILLS_DIR: join(R, "skills"),
  });
  invalidateConfigCache();
  base = ouvrirBase({ backend: "sqlite", path: join(R, "user_db", "app.db") });
  await initDb(base);
});

afterEach(async () => {
  await base.fermer();
  restaurer();
  invalidateConfigCache();
  rmSync(join(R, "user_db", "secret"), { recursive: true, force: true });
  rmSync(R, { recursive: true, force: true });
});

describe("backup of an unreadable folder", () => {
  it.skipIf(process.getuid?.() === 0)(
    "lists the folder in backup-warnings and names the archive incomplete",
    async () => {
      const secret = join(R, "user_db", "secret");
      mkdirSync(secret);
      writeFileSync(join(secret, "f.txt"), "x");
      chmodSync(secret, 0o000);
      const warn = vi.fn();
      try {
        const { file: chemin, name: nom } = await makeBackupZip(base, "db", {
          folder: R,
          now: () => 1_800_000_000,
          journal: { debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() } as unknown as Journal,
        });
        const zf = await LecteurZip.ouvrir(chemin);
        expect(warn).toHaveBeenCalledWith(
          expect.stringContaining("[backup] 1 entry(ies) skipped (see backup-warnings.txt in the archive)"),
        );
        expect(nom).toMatch(/_incomplete\.zip$/u);
        expect((await zf.lireNom("backup-warnings.txt")).toString()).toBe(
          `Skipped files (unreadable from the host):\n${secret} — EACCES: permission denied, opendir\n`,
        );
        await zf.fermer();
      } finally {
        chmodSync(secret, 0o700);
      }
    },
  );
});
