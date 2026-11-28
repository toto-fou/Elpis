// SPDX-License-Identifier: MIT
/** packages/security/test/chiffrement-explicite.test.ts — `APP_ENCRYPTION_KEY_PATH`: the explicit file is read by the read-only lookup and never created. */
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { cleFernetPresente, configurerChiffrement, decryptStrict, Fernet } from "../src/chiffrement";

const dossiers: string[] = [];

function dossier(): string {
  const d = mkdtempSync(join(tmpdir(), "elpis-cle-explicite-"));
  dossiers.push(d);
  return d;
}

afterAll(() => {
  for (const d of dossiers) rmSync(d, { recursive: true, force: true });
});

describe("legacy key: explicit file", () => {
  it("reads the explicit file and creates nothing, even next to the database", () => {
    const d = dossier();
    const cle = Fernet.generateKey();
    const explicite = join(d, "encryption.key");
    writeFileSync(explicite, `${cle}\n`);
    configurerChiffrement({ fichierCle: join(d, "user_db", ".encryption_key"), fichierExplicite: explicite });
    expect(decryptStrict(new Fernet(cle).encrypt(Buffer.from("probe")))).toBe("probe");
    expect(existsSync(join(d, "user_db"))).toBe(false);
    expect(readdirSync(d)).toEqual(["encryption.key"]);
  });

  it("a missing, blank or relative explicit file gives no key and leaves the folder as it is", () => {
    const d = dossier();
    const vide = join(d, "vide.key");
    writeFileSync(vide, "  \n");
    for (const explicite of [join(d, "absente", "encryption.key"), vide, "relatif.key"]) {
      configurerChiffrement({ fichierCle: join(d, ".encryption_key"), fichierExplicite: explicite });
      expect(cleFernetPresente()).toBe(false);
    }
    expect(readdirSync(d)).toEqual(["vide.key"]);
  });
});
