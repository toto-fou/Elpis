// SPDX-License-Identifier: MIT
/** apps/core/test/ops/backup-progress.test.ts — a backup is built on disk ($TMPDIR, else /var/tmp), reports each part it saves, and an abort removes its archive; the CLI prints that progress on stderr. */
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { initialiserBase, ouvrirBase } from "@elpis/db";
import type { Base } from "@elpis/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { sauvegarder } from "../../src/cli/sauvegarde";
import { dossierConstruction, makeBackupZip } from "../../src/ops/sauvegarde";
import type { ProgresSauvegarde } from "../../src/ops/sauvegarde";

let R: string;
let base: Base;
let restaurer: () => void;

beforeEach(async () => {
  R = mkdtempSync(join(tmpdir(), "elpis-backup-progress-"));
  mkdirSync(join(R, "user_db", "notes"), { recursive: true });
  for (let i = 0; i < 3; i++) writeFileSync(join(R, "user_db", "notes", `n${i}.txt`), "note ".repeat(100));
  mkdirSync(join(R, "construction"));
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
  vi.stubEnv("TMPDIR", join(R, "construction"));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await base.fermer();
  restaurer();
  invalidateConfigCache();
  rmSync(R, { recursive: true, force: true });
});

describe("where a backup is built", () => {
  it("$TMPDIR when set, else /var/tmp (disk), never /tmp", () => {
    expect(dossierConstruction()).toBe(join(R, "construction"));
    vi.stubEnv("TMPDIR", "");
    expect(dossierConstruction()).toBe("/var/tmp");
  });

  it("the archive and the database snapshot go there", async () => {
    const vus: string[] = [];
    const { chemin } = await makeBackupZip(base, "db", {
      progression: () => void vus.push(...readdirSync(join(R, "construction"))),
    });
    expect(chemin.startsWith(`${join(R, "construction")}/`)).toBe(true);
    expect(vus.some((n) => n.endsWith(".db"))).toBe(true);
  });
});

describe("progress and abort", () => {
  it("reports each part, then members and bytes read", async () => {
    const etapes: ProgresSauvegarde[] = [];
    await makeBackupZip(base, "full", { progression: (p) => void etapes.push(p), inclureAudit: false });
    expect([...new Set(etapes.map((p) => p.step))]).toEqual([
      "base de données",
      "user_db",
      "bacs",
      "serveurs MCP",
      "apparences",
      "compétences",
      "fin de l'archive",
    ]);
    const fin = etapes.at(-1) as ProgresSauvegarde;
    expect(fin.files).toBe(4);
    expect(fin.bytes).toBeGreaterThan(1500);
  });

  it("an abort removes the archive and is thrown", async () => {
    const arret = new AbortController();
    await expect(
      makeBackupZip(base, "db", {
        signal: arret.signal,
        progression: (p) => {
          if (p.step === "user_db") arret.abort();
        },
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(readdirSync(join(R, "construction"))).toEqual([]);
  });

  it("./elpis backup: one stderr line every 30 s off a terminal, a line rewritten every second on one", async () => {
    for (const [terminal, pas] of [
      [false, 31_000],
      [true, 1_100],
    ] as const) {
      let t = 0;
      let erreur = "";
      const code = await sauvegarder(["db"], {
        base,
        terminal,
        maintenant: () => (t += pas),
        sorties: { sortie: () => undefined, erreur: (x) => void (erreur += x) },
      });
      expect(code).toBe(0);
      const lignes = erreur.split(terminal ? "\r\x1b[K" : "\n").filter(Boolean);
      expect(lignes[0]).toMatch(/^Sauvegarde : base de données — 0 fichier\(s\), 0 o lus \(\d+ s\)/u);
      expect(lignes.at(-1)).toMatch(
        terminal
          ? /^Sauvegarde : fin de l'archive — 4 fichier\(s\), .* lus \(\d+ s\)\n$/u
          : /^Sauvegarde : fin de l'archive/u,
      );
    }
  });
});
