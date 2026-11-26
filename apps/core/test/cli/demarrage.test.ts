// SPDX-License-Identifier: MIT
/** apps/core/test/cli/demarrage.test.ts — tâches de démarrage d'exploitation : sonde des capacités du serveur llama dans main et dans l'admin (lifespan de server/app.py), purges des autres lots inscrites à l'entretien. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CycleDeVie } from "../../src/cycle";
import type { Evenements } from "../../src/events/branchement";
import { creerFamillesExploitation } from "../../src/ops/http-routes";
import { inscrirePurge, runMaintenanceOnce } from "../../src/ops/entretien";
import type { NomPurge } from "../../src/ops/entretien";
import { reglerJournalPourTests } from "../../src/turn/journal-run";
import { journalMuet } from "../aides";

const PURGES: NomPurge[] = [
  "stale_locks",
  "usage_events",
  "tool_call_metrics",
  "daily_reports",
  "session_messages",
  "routine_runs",
  "webhook_deliveries",
  "action_cache",
  "generated_images",
];

afterEach(() => {
  for (const n of PURGES) inscrirePurge(n, null);
  vi.unstubAllEnvs();
});

describe("démarrage des process", () => {
  it("la sonde des capacités du serveur llama part au démarrage de main comme de l'admin ; main sonde aussi le moteur déclaré", async () => {
    const dossier = mkdtempSync(join(tmpdir(), "elpis-demarrage-"));
    writeFileSync(join(dossier, "config.json"), "{}");
    const restaurer = surchargerConfig({ CONFIG_JSON_PATH: join(dossier, "config.json") });
    invalidateConfigCache();
    const t = ouvrirBaseDeTest("sqlite");
    const base = t.base;
    const evenements = {
      systemEvents: { broadcast: () => Promise.resolve() },
      versMain: undefined,
      diffuserPartout: () => Promise.resolve(),
    } as unknown as Evenements;
    try {
      for (const mode of ["admin", "main"] as const) {
        const vus: string[] = [];
        const serveur = createServer((req, rep) => {
          vus.push(String(req.url));
          rep.writeHead(404).end();
        });
        await new Promise<void>((ok) => serveur.listen(0, "127.0.0.1", ok));
        const port = (serveur.address() as AddressInfo).port;
        const urlAvant = surchargerConfig({ LLAMA_URL: `http://127.0.0.1:${port}/v1/chat/completions` });
        const cycle = new CycleDeVie(journalMuet);
        creerFamillesExploitation({ base, cycle, journal: journalMuet, evenements });
        await cycle.demarrer(mode);
        // main sonde aussi le profil llama.cpp en arrière-plan : santé, modèles, version (/props), métriques, tokenisation.
        const attendus =
          mode === "main"
            ? ["/props", "/slots", "/health", "/v1/models", "/metrics", "/tokenize"]
            : ["/slots"];
        for (let n = 0; n < 300 && !attendus.every((u) => vus.includes(u)); n++)
          await new Promise((r) => setTimeout(r, 10));
        if (mode === "admin") expect(vus, mode).toEqual(["/props", "/slots"]);
        else expect(new Set(vus), mode).toEqual(new Set(attendus));
        cycle.annoncerArret();
        await cycle.executerArrets(2_000, 2_000);
        urlAvant();
        await new Promise((ok) => serveur.close(ok));
      }
    } finally {
      await t.fermer();
      restaurer();
      invalidateConfigCache();
      rmSync(dossier, { recursive: true, force: true });
    }
  });

  it("entretien : runs de routines, livraisons webhook, ancres du bureau, images générées, verrous, tmp d'upload et cache Office balayés comme le Python", async () => {
    const dossier = mkdtempSync(join(tmpdir(), "elpis-purges-"));
    for (const [nom, sous] of [
      ["ELPIS_CHAT_LOCK_DIR", "chat_locks"],
      ["ELPIS_OFFICE_LOCK_DIR", "office_locks"],
      ["APP_OFFICE_CACHE_DIR", "office"],
      ["APP_SANDBOX_DIR", "sandboxes"],
    ] as const)
      vi.stubEnv(nom, join(dossier, sous));
    vi.stubEnv("PATH", join(dossier, "sans-docker"));
    writeFileSync(join(dossier, "config.json"), "{}");
    const restaurer = surchargerConfig({
      CONFIG_JSON_PATH: join(dossier, "config.json"),
      DB_PATH: join(dossier, "app.db"),
    });
    invalidateConfigCache();
    reglerJournalPourTests({ dossier: join(dossier, "runs"), maintenant: () => 1_800_000_000 });
    const t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    const vieux = 1_000_000;
    await t.base.exec("PRAGMA foreign_keys=OFF");
    await t.base.exec(
      `INSERT INTO editor_routine_runs(routine_id, owner_user_id, status, started_at) VALUES (1, 1, 'ok', ${vieux}), (1, 1, 'running', ${vieux});` +
        `INSERT INTO editor_webhook_deliveries(delivery_id, routine_id, received_at) VALUES ('d', 1, ${vieux});` +
        `INSERT INTO session_messages(user_id, app, session_id, role, content, ts) VALUES (1, 'chat', 's', 'user', 'vieux', ${vieux});`,
    );
    const evenements = {
      systemEvents: { broadcast: () => Promise.resolve() },
      versMain: undefined,
      diffuserPartout: () => Promise.resolve(),
    } as unknown as Evenements;
    creerFamillesExploitation({
      base: t.base,
      cycle: new CycleDeVie(journalMuet),
      journal: journalMuet,
      evenements,
    });
    try {
      const out = await runMaintenanceOnce(t.base, { journal: journalMuet });
      expect(
        [
          "usage_events",
          "tool_call_metrics",
          "daily_reports",
          "session_messages",
          "routine_runs",
          "webhook_deliveries",
          "action_cache",
          "generated_images",
          "stale_locks",
        ].map((k) => out[k]),
      ).toEqual([0, 0, 0, 1, 1, 1, 0, 0, 0]);
      expect(["office_cache" in out, "orphan_parts" in out]).toEqual([false, false]);
      expect(await t.base.valeurs("SELECT status FROM editor_routine_runs")).toEqual([["running"]]);
    } finally {
      reglerJournalPourTests(null);
      await t.fermer();
      restaurer();
      invalidateConfigCache();
      rmSync(dossier, { recursive: true, force: true });
    }
  });
});
