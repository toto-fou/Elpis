// SPDX-License-Identifier: MIT
/** apps/core/test/admin/silent-failures.test.ts — console fallbacks keep their value but trace the failure. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createUser, dependancesParDefaut, ligneUtilisateur } from "@elpis/auth";
import { brancherJournal, HttpError } from "@elpis/common";
import { httpsPorts, invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { lireConfigJson } from "../../src/admin/config-sous-verrou";
import { estFichier } from "../../src/admin/prompts-systeme";
import { creerFamilleAdminComptes } from "../../src/admin/routes-comptes";
import { appTest, journalMuet } from "../aides";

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
    writeFileSync(join(dossier, "config.json"), '{"security": {"https": {"main_port": "abc"}}}');
    invalidateConfigCache();
    expect(httpsPorts()).toEqual({ main: 443, admin: 8443 });
    expect(avertissements.join("\n")).toContain("security.https.main_port");
  });

  it("a missing prompt file is an expected absence, not a warning", () => {
    expect(estFichier(join(dossier, "absent.md"))).toBe(false);
    expect(avertissements).toEqual([]);
  });
});

describe("rights lists that cannot be read are an error, not an empty list", () => {
  it("unreadable grants or group policies answer 503", async () => {
    const t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    const chef = await createUser(t.base, "chef", "mdp-chef-1", { isAdmin: 1 });
    const cible = await createUser(t.base, "bob", "mdp-bob-12", {});
    const app = await appTest({
      mode: "admin",
      familles: [
        creerFamilleAdminComptes({
          base: t.base,
          auth: dependancesParDefaut(t.base),
          journal: journalMuet,
          revoquer: async () => null,
        }),
      ],
      gardes: {
        admin: async (req) => {
          const ligne = await ligneUtilisateur(t.base, chef);
          req.utilisateur = { id: chef, username: ligne ? String(ligne.username) : null };
          if (!ligne) throw new HttpError(401, "not logged in");
        },
      },
    });
    try {
      await t.base.run("DROP TABLE oauth_tokens", []);
      await t.base.run("DROP TABLE llm_engine_policies", []);
      const g = await app.inject({ method: "GET", url: `/api/admin/users/${cible}/access` });
      const p = await app.inject({ method: "GET", url: "/api/admin/groups" });
      expect([g.statusCode, p.statusCode]).toEqual([503, 503]);
    } finally {
      await app.close();
      await t.fermer();
    }
  });
});
