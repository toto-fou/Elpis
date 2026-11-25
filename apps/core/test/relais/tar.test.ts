// SPDX-License-Identifier: MIT
/** apps/core/test/relais/tar.test.ts — octets exacts de l'archive tar du miroir des skills (ustar, nom long et accentué en pax, bourrage à 10 Kio). */
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { archiverDossier } from "../../src/relais/tar";

const racine = mkdtempSync(join(tmpdir(), "tar-relais-"));
afterAll(() => rmSync(racine, { recursive: true, force: true }));

function ecrire(relatif: string, contenu: string): void {
  const chemin = join(racine, relatif);
  mkdirSync(join(chemin, ".."), { recursive: true });
  writeFileSync(chemin, contenu, { mode: 0o644 });
  chmodSync(chemin, 0o644);
  utimesSync(chemin, 1_700_000_000, 1_700_000_000);
}

describe("archiverDossier du relais", () => {
  it("octets stables : tri, pax pour nom long ou accentué, __pycache__ exclu, fin d'archive bourrée", () => {
    ecrire("SKILL.md", "# skill\n");
    ecrire("sous/b.txt", "b".repeat(700));
    ecrire("sous/a.txt", "a");
    ecrire("__pycache__/x.pyc", "x");
    ecrire("é.txt", "accent");
    ecrire(`${"long/".repeat(25)}fin.txt`, "long");
    const archive = archiverDossier(racine);
    expect(archive.length % 10240).toBe(0);
    expect(archive.subarray(257, 262).toString("latin1")).toBe("ustar");
    expect(createHash("sha256").update(archive).digest("hex")).toBe(
      "dff4d47ab8bc05be7be9524366cbce09497778d1d023fbea706ff863fd8c7d74",
    );
  });
});
