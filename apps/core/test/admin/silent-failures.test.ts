// SPDX-License-Identifier: MIT
/** apps/core/test/admin/silent-failures.test.ts — console fallbacks keep their value but trace the failure. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { brancherJournal } from "@elpis/common";
import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { lireConfigJson } from "../../src/admin/config-sous-verrou";
import { estFichier } from "../../src/admin/prompts-systeme";
import { portsHttps } from "../../src/admin/securite";

describe("admin fallbacks are traced", () => {
  let dossier: string;
  let restaurer: () => void;
  let avertissements: string[];

  beforeEach(() => {
    dossier = mkdtempSync(join(tmpdir(), "elpis-admin-sf-"));
    avertissements = [];
    brancherJournal(() => ({
      debug: () => undefined,
      info: () => undefined,
      warn: (...a: unknown[]) => void avertissements.push(a.join(" ")),
      error: () => undefined,
    }));
    restaurer = surchargerConfig({ CONFIG_JSON_PATH: join(dossier, "config.json") });
    invalidateConfigCache();
  });

  afterEach(() => {
    brancherJournal(null);
    restaurer();
    rmSync(dossier, { recursive: true, force: true });
  });

  it("an unreadable config.json still yields {} but is warned about, without its content", () => {
    writeFileSync(join(dossier, "config.json"), '{"secret": "hunter2", ');
    expect(lireConfigJson()).toEqual({});
    expect(avertissements.join("\n")).toContain("[admin] config.json unreadable");
    expect(avertissements.join("\n")).not.toContain("hunter2");
  });

  it("invalid HTTPS ports fall back to the defaults with a warning", () => {
    expect(portsHttps({ security: { https: { main_port: "abc" } } })).toEqual({ main: 443, admin: 8443 });
    expect(avertissements.join("\n")).toContain("[admin] HTTPS ports unreadable");
  });

  it("a missing prompt file is an expected absence, not a warning", () => {
    expect(estFichier(join(dossier, "absent.md"))).toBe(false);
    expect(avertissements).toEqual([]);
  });
});
