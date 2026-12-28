// SPDX-License-Identifier: MIT
/** apps/core/test/cli/inventaire.test.ts — routes de B1-34 montées par `composeCore` dans les process de `routes-inventory.json`, sous la bonne garde. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { invalidateConfigCache, overrideConfig } from "@elpis/config";
import { initDb } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import { forgetAuditConfiguration } from "@elpis/security";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { composeCore } from "../../src/composition";
import { installerCrochetJournal } from "../../src/journal";
import { installerDiffusion } from "../../src/llm/ports";
import { installerRelaisModeles } from "../../src/llm/cache-modeles";
import { appTest, journalMuet } from "../aides";
import { dependancesAuth } from "./aides";

/** Fichiers Python du lot et accès attendu de chaque route (`_require_staff` = staff, `internal_router` = interne). */
const MODULES: Readonly<Record<string, string>> = {
  "POST /api/admin/restart": "admin",
  "POST /api/admin/internal/restart-self": "interne",
  "POST /api/admin/cache/invalidate": "admin",
  "GET /api/admin/skins": "admin",
  "PUT /api/admin/skins": "admin",
  "POST /api/admin/skins": "admin",
  "POST /api/admin/skins/import": "admin",
  "GET /api/admin/skins/:skin_id/export": "admin",
  "GET /api/admin/skins/:skin_id": "admin",
  "DELETE /api/admin/skins/:skin_id": "admin",
  "GET /api/admin/runs/accounts": "staff",
  "GET /api/admin/runs": "staff",
  "GET /api/admin/runs/:run_id/timeline": "admin",
  "GET /api/admin/runs/:run_id/export": "admin",
  "GET /api/admin/database": "admin",
  "POST /api/admin/database/test": "admin",
  "POST /api/admin/database/save": "admin",
  "POST /api/admin/database/simulate": "admin",
  "POST /api/admin/database/migrate": "admin",
  "POST /api/admin/database/sqlite": "admin",
  "GET /api/admin/database/job": "admin",
  "POST /api/admin/restore": "admin",
  "GET /api/admin/backup/remote": "admin",
  "POST /api/admin/backup/remote": "admin",
  "POST /api/admin/backup/remote/key": "admin",
  "POST /api/admin/backup/remote/password": "admin",
  "POST /api/admin/backup/remote/test": "admin",
  "POST /api/admin/backup/remote/send": "admin",
};

/** Routes ajoutées par rapport à l'inventaire Python (journal des routes) : process et accès. */
const AJOUTEES: Readonly<Record<string, readonly [string[], string]>> = {
  "GET /api/internal/generations": [["main"], "interne"],
  "POST /api/internal/git/pr": [["main"], "service"],
  "GET /api/internal/desktop/anchor": [["main"], "service"],
  "POST /api/internal/desktop/anchor": [["main"], "service"],
  "POST /api/admin/backup/job": [["admin"], "admin"],
  "GET /api/admin/backup/job": [["admin"], "admin"],
  "POST /api/admin/backup/job/cancel": [["admin"], "admin"],
  "GET /api/admin/backup/job/archive": [["admin"], "admin"],
};

interface RouteInventaire {
  methodes: string[];
  chemin: string;
  process: string[];
}

function cheminFastify(chemin: string): string {
  return chemin.replace(/\{([a-z_]+)\}/gu, ":$1");
}

describe("inventaire des routes de B1-34", () => {
  let dossier: string;
  let restaurer: () => void;
  const auditAvant = process.env["ELPIS_AUDIT_DIR"];

  beforeAll(() => {
    dossier = mkdtempSync(join(tmpdir(), "elpis-inventaire-b134-"));
    writeFileSync(join(dossier, "config.json"), "{}");
    process.env["ELPIS_AUDIT_DIR"] = join(dossier, "audit");
    restaurer = overrideConfig({ CONFIG_JSON_PATH: join(dossier, "config.json") });
    invalidateConfigCache();
  });

  afterAll(() => {
    restaurer();
    if (auditAvant === undefined) delete process.env["ELPIS_AUDIT_DIR"];
    else process.env["ELPIS_AUDIT_DIR"] = auditAvant;
    forgetAuditConfiguration();
    installerCrochetJournal(null);
    installerDiffusion(null);
    installerRelaisModeles(null);
    rmSync(dossier, { recursive: true, force: true });
  });

  it("chaque route du lot dans ses process, sous sa garde, et rien d'autre", async () => {
    const inventaire = JSON.parse(
      readFileSync(new URL("../vecteurs/routes-inventory.json", import.meta.url), "utf-8"),
    ) as { routes: RouteInventaire[] };
    const attendues = inventaire.routes.filter((r) =>
      Object.hasOwn(MODULES, `${r.methodes[0]} ${cheminFastify(r.chemin)}`),
    );
    expect(attendues).toHaveLength(Object.keys(MODULES).length);
    const t = ouvrirBaseDeTest("sqlite");
    await initDb(t.base);
    try {
      for (const mode of ["main", "admin"] as const) {
        const c = await composeCore(mode, t.base, journalMuet, dependancesAuth(t.base));
        const app = await appTest({ ...c, mode });
        const montees = new Map<string, (typeof app.elpis.routes)[number]>(
          app.elpis.routes.flatMap((r) => r.methodes.map((m) => [`${m} ${r.chemin}`, r] as const)),
        );
        for (const r of attendues) {
          const cle = `${r.methodes[0]} ${cheminFastify(r.chemin)}`;
          const m = montees.get(cle);
          // The restart channel serves both processes; every other route here belongs to a console family.
          const family = cle.includes("/internal/") ? "internal-restart" : "admin-";
          if (r.process.includes(mode))
            expect([m?.acces, m?.famille.startsWith(family)], `${mode} ${cle}`).toEqual([MODULES[cle], true]);
          else expect(m, `${mode} ${cle}`).toBeUndefined();
        }
        for (const [cle, [process, acces]] of Object.entries(AJOUTEES)) {
          expect(inventaire.routes.some((r) => `${r.methodes[0]} ${cheminFastify(r.chemin)}` === cle)).toBe(
            false,
          );
          expect(montees.get(cle)?.acces, `${mode} ${cle}`).toBe(process.includes(mode) ? acces : undefined);
        }
        await app.close();
        c.events.systemEvents.fermer({ type: "fin" });
      }
    } finally {
      await t.fermer();
    }
  });
});
