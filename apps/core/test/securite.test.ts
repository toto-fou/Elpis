// SPDX-License-Identifier: MIT
/** apps/core/test/securite.test.ts — the core reads the legacy master key next to the database, the environment first, and never creates it. */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { surchargerConfig } from "@elpis/config";
import { brancherJournal as brancherJournalMcp } from "@elpis/mcp";
import { brancherJournal, cleFernetPresente, decryptStrict, deriveFernetKey, Fernet } from "@elpis/security";

import { configurerSecuriteDuCore } from "../src/securite";

const dossier = mkdtempSync(join(tmpdir(), "elpis-securite-"));
afterAll(() => rmSync(dossier, { recursive: true, force: true }));

const tokenOf = (key: string, text: string): string => new Fernet(key).encrypt(Buffer.from(text, "utf8"));

describe("legacy encryption of the core", () => {
  it("reads the key file next to the database, and creates none when it is missing", () => {
    const restaurer = surchargerConfig({ DB_PATH: join(dossier, "user_db", "app.db") });
    try {
      configurerSecuriteDuCore({});
      expect(cleFernetPresente()).toBe(false);
      expect(existsSync(join(dossier, "user_db", ".encryption_key"))).toBe(false);
      const key = Fernet.generateKey();
      mkdirSync(join(dossier, "user_db"));
      writeFileSync(join(dossier, "user_db", ".encryption_key"), `${key}\n`);
      configurerSecuriteDuCore({});
      expect(decryptStrict(tokenOf(key, "secret é"))).toBe("secret é");
    } finally {
      restaurer();
    }
  });

  it("the environment key wins over the file", () => {
    const restaurer = surchargerConfig({ DB_PATH: join(dossier, "autre", "app.db") });
    try {
      mkdirSync(join(dossier, "autre"));
      writeFileSync(join(dossier, "autre", ".encryption_key"), Fernet.generateKey());
      configurerSecuriteDuCore({ APP_ENCRYPTION_KEY: "une phrase secrète quelconque" });
      expect(decryptStrict(tokenOf(deriveFernetKey("une phrase secrète quelconque"), "x"))).toBe("x");
    } finally {
      restaurer();
    }
  });
});

describe("journal des paquets", () => {
  it("un seul branchement : celui de @elpis/security sert aussi @elpis/mcp", () => {
    expect(brancherJournalMcp).toBe(brancherJournal);
  });
});
