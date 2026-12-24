// SPDX-License-Identifier: MIT
/** apps/core/test/accounts/silent-failures.test.ts — account fallbacks keep their value but trace the failure. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { brancherJournal } from "@elpis/common";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { readInstanceConfig, sessionAccountId } from "../../src/accounts/http-routes";

describe("accounts fallbacks are traced", () => {
  let dossier: string;
  let avertissements: string[];

  beforeEach(() => {
    dossier = mkdtempSync(join(tmpdir(), "elpis-accounts-sf-"));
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

  it("an unreadable instance config yields {} with a warning that does not echo the file", async () => {
    const chemin = join(dossier, "config.json");
    writeFileSync(chemin, '{"password": "hunter2", ');
    expect(await readInstanceConfig(chemin)).toEqual({});
    expect(avertissements.join("\n")).toContain("[accounts] config.json unreadable");
    expect(avertissements.join("\n")).not.toContain("hunter2");
  });

  it("a session user id that is not an integer is refused, not thrown", () => {
    expect(sessionAccountId(() => "abc")).toBeNull();
    expect(sessionAccountId(() => ({}))).toBeNull();
  });
});
