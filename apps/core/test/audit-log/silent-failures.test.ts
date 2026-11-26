// SPDX-License-Identifier: MIT
/** apps/core/test/audit-log/silent-failures.test.ts — audit witness failures are reported and fail closed. */
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { brancherJournal } from "@elpis/common";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { chercherJournal } from "../../src/audit-log/recherche";
import { ecrireTemoinGel, ecrireTemoinReglages, lireTemoinGel } from "../../src/audit-log/reglages";

describe("audit witnesses", () => {
  let dossier: string;
  let avertissements: string[];

  beforeEach(() => {
    dossier = mkdtempSync(join(tmpdir(), "elpis-audit-sf-"));
    avertissements = [];
    brancherJournal(() => ({
      debug: () => undefined,
      info: () => undefined,
      warn: (...a: unknown[]) => void avertissements.push(a.join(" ")),
      error: () => undefined,
    }));
  });

  afterEach(() => {
    brancherJournal(null);
    rmSync(dossier, { recursive: true, force: true });
  });

  it("an absent hold witness means no hold, silently", () => {
    expect(lireTemoinGel(dossier)).toBeNull();
    expect(avertissements).toEqual([]);
  });

  it("a hold witness that exists but cannot be read keeps the hold (fail closed) and is warned about", () => {
    symlinkSync(".hold", join(dossier, ".hold"));
    expect(lireTemoinGel(dossier)).toBe("");
    expect(avertissements.join("\n")).toContain("[audit] hold witness unreadable, hold assumed");
  });

  it("witnesses that cannot be written report false and warn", () => {
    const absent = join(dossier, "nope");
    expect(ecrireTemoinGel(absent, "motif")).toBe(false);
    expect(
      ecrireTemoinReglages(absent, {
        retention_days: 30,
        hold: false,
        hold_reason: "",
        forwarding_expected: false,
      }),
    ).toBe(false);
    expect(avertissements.join("\n")).toContain("[audit] hold witness not written");
    expect(avertissements.join("\n")).toContain("[audit] settings witness not written");
  });
});

describe("audit search gaps are visible", () => {
  let dossier: string;
  const PERIODE = { du: "2026-11-01", au: "2026-11-07" };

  beforeEach(() => {
    dossier = mkdtempSync(join(tmpdir(), "elpis-audit-gaps-"));
  });
  afterEach(() => rmSync(dossier, { recursive: true, force: true }));

  it("a file that cannot be opened is listed in skipped_files", async () => {
    writeFileSync(join(dossier, "audit-2026-11-05.jsonl"), "{}\n");
    symlinkSync("audit-2026-11-06.jsonl", join(dossier, "audit-2026-11-06.jsonl"));
    const page = await chercherJournal({ dossier, filtres: PERIODE });
    expect(page.skipped_files).toEqual(["audit-2026-11-06.jsonl"]);
  });

  it("an unreadable audit folder is a 503, an absent one is an empty result", async () => {
    await expect(
      chercherJournal({ dossier: join(dossier, "absent"), filtres: PERIODE }),
    ).resolves.toMatchObject({
      events: [],
    });
    writeFileSync(join(dossier, "fichier"), "x");
    await expect(
      chercherJournal({ dossier: join(dossier, "fichier"), filtres: PERIODE }),
    ).rejects.toMatchObject({
      statusCode: 503,
    });
  });

  it("a cursor that decodes to a non-object is a 400", async () => {
    const curseur = Buffer.from("null").toString("base64url");
    await expect(chercherJournal({ dossier, filtres: PERIODE, curseur })).rejects.toMatchObject({
      statusCode: 400,
    });
  });
});
