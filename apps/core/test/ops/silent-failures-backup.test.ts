// SPDX-License-Identifier: MIT
/** apps/core/test/ops/silent-failures-backup.test.ts — a backup never drops an unreadable folder without saying so. */
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { initialiserBase, ouvrirBase } from "@elpis/db";
import type { Base } from "@elpis/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Journal } from "../../src/journal";
import { makeBackupZip } from "../../src/ops/sauvegarde";
import { LecteurZip } from "../../src/ops/zip-disque";

let R: string;
let base: Base;
let restaurer: () => void;

beforeEach(async () => {
  R = mkdtempSync(join(tmpdir(), "elpis-silent-backup-"));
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
        const { chemin, nom } = await makeBackupZip(base, "db", {
          dossier: R,
          maintenant: () => 1_800_000_000,
          journal: { debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() } as unknown as Journal,
        });
        const zf = await LecteurZip.ouvrir(chemin);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining("entrée(s) ignorée(s)"));
        expect(nom).toMatch(/_incomplet\.zip$/u);
        expect((await zf.lireNom("backup-warnings.txt")).toString()).toBe(
          `Fichiers ignorés (illisibles depuis l'hôte) :\n${secret} — PermissionError: [Errno 13] Permission denied\n`,
        );
        await zf.fermer();
      } finally {
        chmodSync(secret, 0o700);
      }
    },
  );
});
