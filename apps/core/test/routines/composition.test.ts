// SPDX-License-Identifier: MIT
/** apps/core/test/routines/composition.test.ts — routines wiring in the composition: scheduler and routes in main only, started and stopped by the life cycle with no leftover timer. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { DependancesAuth, DependancesJetons } from "@elpis/auth";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { oublierConfigurationAudit } from "@elpis/security";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { composer } from "../../src/composition";
import { CycleDeVie } from "../../src/cycle";
import { installerCrochetJournal } from "../../src/journal";
import { installerPublicationNotifications } from "../../src/notifications/envoi";
import { installLeader, processLeader } from "../../src/routines/leader";
import { installScheduler, processScheduler } from "../../src/routines/scheduler";
import { appTest, journalMuet } from "../aides";

/** Routes of B1-24 under session (`routes-inventory.json`: main only); the webhook delivery is public. */
const ROUTES_ROUTINES = [
  "GET /api/routines",
  "POST /api/routines",
  "GET /api/routines/:routine_id",
  "PUT /api/routines/:routine_id",
  "DELETE /api/routines/:routine_id",
  "POST /api/routines/:routine_id/enable",
  "POST /api/routines/:routine_id/disable",
  "POST /api/routines/:routine_id/run-now",
  "GET /api/routines/:routine_id/runs",
  "POST /api/routines/:routine_id/runs/:run_id/stop",
  "POST /api/routines/:routine_id/webhook/rotate",
  "POST /api/routines/:routine_id/webhook/disable",
  "POST /api/routines/:routine_id/webhook/filter",
];

let t: BaseDeTest;
let dir: string;
const saved = { cron: process.env["CRON_LOCK_PATH"], audit: process.env["ELPIS_AUDIT_DIR"] };

function dep(base: BaseDeTest["base"]): DependancesAuth & DependancesJetons {
  return {
    base,
    config: () => ({}),
    attributsCookie: () => ({
      cookie_name: "mcpwebui_session",
      same_site: "lax",
      https_only: false,
      max_age: 86400,
    }),
    secret: () => "secret-de-test",
    jetonService: () => "",
    revoquerOauth: async () => 0,
    maintenant: () => 1_791_331_200,
  };
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "elpis-routines-composition-"));
  process.env["CRON_LOCK_PATH"] = join(dir, "cron.lock");
  process.env["ELPIS_AUDIT_DIR"] = join(dir, "audit");
  t = ouvrirBaseDeTest("sqlite");
  await initialiserBase(t.base);
});

afterEach(async () => {
  installLeader(null);
  installScheduler(null);
  installerCrochetJournal(null);
  installerPublicationNotifications(null);
  oublierConfigurationAudit();
  for (const [key, value] of [
    ["CRON_LOCK_PATH", saved.cron],
    ["ELPIS_AUDIT_DIR", saved.audit],
  ] as const)
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  await t.fermer();
  rmSync(dir, { recursive: true, force: true });
});

describe("routines dans la composition", () => {
  it("main : planificateur et leader installés, démarrés au cycle, arrêtés sans retenir le process", async () => {
    const lines: string[] = [];
    const cycle = new CycleDeVie(journalMuet);
    await composer("main", t.base, journalMuet, dep(t.base), undefined, { cycle });
    installerCrochetJournal((_niveau, message) => void lines.push(message));
    const p = processScheduler();
    expect([p !== null, processLeader() !== null]).toEqual([true, true]);
    await cycle.demarrer("main");
    expect(lines.some((l) => l.includes("[ROUTINES] scheduler started"))).toBe(true);
    const start = performance.now();
    await cycle.executerArrets(2000, 2000);
    expect(performance.now() - start).toBeLessThan(1500);
    expect([p?.activeRunCount(), p?.schedulerAlive(), processLeader()?.held]).toEqual([0, false, false]);
  });

  it("admin : ni planificateur ni leader", async () => {
    await composer("admin", t.base, journalMuet, dep(t.base), undefined, {
      cycle: new CycleDeVie(journalMuet),
    });
    expect([processScheduler(), processLeader()]).toEqual([null, null]);
  });

  it("routes des routines (session) et du webhook (publique) montées dans main seul", async () => {
    for (const mode of ["main", "admin"] as const) {
      const c = await composer(mode, t.base, journalMuet, dep(t.base), undefined, {
        cycle: new CycleDeVie(journalMuet),
      });
      const app = await appTest({ ...c, mode });
      const mounted = new Map(
        app.elpis.routes.flatMap((r) => r.methodes.map((m) => [`${m} ${r.chemin}`, r.acces])),
      );
      for (const route of ROUTES_ROUTINES)
        expect(mounted.get(route), `${mode} : ${route}`).toBe(mode === "main" ? "session" : undefined);
      expect(mounted.get("POST /api/webhooks/routines/:routine_id"), mode).toBe(
        mode === "main" ? "public" : undefined,
      );
      await app.close();
      installLeader(null);
      installScheduler(null);
    }
  });
});
