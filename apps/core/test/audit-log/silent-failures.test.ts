// SPDX-License-Identifier: MIT
/** apps/core/test/audit-log/silent-failures.test.ts — audit witness failures are reported and fail closed. */
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { brancherJournal } from "@elpis/common";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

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
    const temoin = join(dossier, ".hold");
    writeFileSync(temoin, "legal hold\n");
    chmodSync(temoin, 0o000);
    try {
      expect(lireTemoinGel(dossier)).toBe("");
      expect(avertissements.join("\n")).toContain("[audit] hold witness unreadable, hold assumed");
    } finally {
      chmodSync(temoin, 0o600);
    }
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
