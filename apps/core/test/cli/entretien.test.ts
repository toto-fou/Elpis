// SPDX-License-Identifier: MIT
/** apps/core/test/cli/entretien.test.ts — passe d'entretien quotidienne (vecteurs), purges inscrites, journaux de runs balayés, boucle et digest. */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { installerMetriquesBoucle } from "../../src/loop/ports";
import { reglerExecutionsPourTests } from "../../src/executions/registre";
import {
  boucleEntretien,
  inscrireDigest,
  inscrirePurge,
  maybeRunDailyDigest,
  runMaintenanceOnce,
} from "../../src/ops/entretien";
import type { NomPurge } from "../../src/ops/entretien";
import { reglerJournalPourTests } from "../../src/turn/journal-run";
import { journalMuet, lignesJournal } from "../aides";

const V = JSON.parse(readFileSync(new URL("../vecteurs/entretien.json", import.meta.url), "utf-8")) as {
  graines: [string, number, string][];
  now: number;
  out: Record<string, number>;
  cles: string[];
  runs: [string, string, number | null][];
  metrique: Record<string, number>[];
};

const NON_PORTEES: NomPurge[] = [
  "metric_events",
  "usage_events",
  "tool_call_metrics",
  "routine_runs",
  "webhook_deliveries",
  "daily_reports",
  "session_messages",
  "action_cache",
];

let t: BaseDeTest;
let dossier: string;
let metriques: [string, number, Record<string, unknown>][];

beforeEach(async () => {
  t = ouvrirBaseDeTest("sqlite");
  await initialiserBase(t.base);
  dossier = mkdtempSync(join(tmpdir(), "elpis-entretien-"));
  metriques = [];
  installerMetriquesBoucle((type, valeur, tags) => metriques.push([type, valeur, tags]));
  reglerExecutionsPourTests({ horloge: () => V.now });
});

afterEach(async () => {
  for (const n of [...NON_PORTEES, "stale_locks", "generated_images"] as NomPurge[]) inscrirePurge(n, null);
  inscrireDigest(null);
  installerMetriquesBoucle(null);
  reglerExecutionsPourTests({ horloge: null });
  reglerJournalPourTests(null);
  await t.fermer();
  rmSync(dossier, { recursive: true, force: true });
});

describe("passe d'entretien (vecteurs)", () => {
  it("mêmes nombres dans le même ordre, exécutions purgées et perdues marquées, trace maintenance_pass", async () => {
    for (const [rid, age, statut] of V.graines) {
      await t.base.run(
        "INSERT INTO runs(id, kind, user_id, started_at, status) VALUES (?, 'chat', 1, ?, ?)",
        [rid, V.now - age, statut],
      );
    }
    for (const n of NON_PORTEES) inscrirePurge(n, () => 0);
    const out = await runMaintenanceOnce(t.base, { balayagesFs: false, journal: journalMuet });
    expect(out).toEqual(V.out);
    expect(Object.keys(out)).toEqual(V.cles);
    expect(await t.base.valeurs("SELECT id, status, ended_at FROM runs ORDER BY id")).toEqual(V.runs);
    expect(metriques).toEqual(V.metrique.map((tags) => ["maintenance_pass", 1, tags]));
  });
});

describe("purges inscrites et balayages", () => {
  it("rétentions passées aux purges, purge en échec ignorée, rétention des métriques à 0 = pas d'appel", async () => {
    const appels: [string, number][] = [];
    for (const n of NON_PORTEES) inscrirePurge(n, (j) => (appels.push([n, j]), 3));
    inscrirePurge("tool_call_metrics", () => {
      throw new Error("table absente");
    });
    const out = await runMaintenanceOnce(t.base, { balayagesFs: false });
    expect(out["tool_call_metrics"]).toBe(0);
    expect(out["usage_events"]).toBe(3);
    expect(appels).toEqual([
      ["metric_events", 90],
      ["usage_events", 180],
      ["routine_runs", 180],
      ["webhook_deliveries", 0],
      ["daily_reports", 400],
      ["session_messages", 180],
      ["action_cache", 0],
    ]);
    const restaurer = surchargerConfig({ METRICS_RETENTION_DAYS: 0 });
    appels.length = 0;
    await runMaintenanceOnce(t.base, { balayagesFs: false });
    restaurer();
    expect(appels.map(([n]) => n)).not.toContain("metric_events");
  });

  it("une purge des usages en échec interrompt la passe (hors try)", async () => {
    inscrirePurge("usage_events", () => {
      throw new Error("base indisponible");
    });
    await expect(runMaintenanceOnce(t.base, { balayagesFs: false })).rejects.toThrow("base indisponible");
    expect(metriques).toEqual([]);
  });

  it("balayages des dossiers : journaux de runs terminés supprimés (sweep de B1-20b), purges absentes sautées", async () => {
    reglerJournalPourTests({ dossier, maintenant: () => V.now });
    const chat = join(dossier, "u1-c1");
    mkdirSync(chat, { recursive: true, mode: 0o700 });
    for (const [rid, age] of [
      ["vieux", 3600],
      ["frais", 10],
    ] as const) {
      writeFileSync(join(chat, `${rid}.jsonl`), "{}\n");
      writeFileSync(join(chat, `${rid}.end`), "");
      utimesSync(join(chat, `${rid}.end`), V.now - age, V.now - age);
    }
    inscrirePurge("stale_locks", () => 2);
    const out = await runMaintenanceOnce(t.base);
    expect([out["stale_locks"], out["run_journals"], "office_cache" in out, "orphan_parts" in out]).toEqual([
      2,
      1,
      false,
      false,
    ]);
    expect([existsSync(join(chat, "vieux.jsonl")), existsSync(join(chat, "frais.jsonl"))]).toEqual([
      false,
      true,
    ]);
  });
});

describe("digest et boucle", () => {
  it("digest : réglage relu sur disque (faux par défaut), échec journalisé sans exception", async () => {
    const config = join(dossier, "config.json");
    writeFileSync(config, "{}");
    const restaurer = surchargerConfig({ CONFIG_JSON_PATH: config });
    try {
      let n = 0;
      inscrireDigest(() => n++);
      await maybeRunDailyDigest();
      expect(n).toBe(0);
      writeFileSync(config, JSON.stringify({ maintenance: { daily_digest_enabled: true } }));
      await maybeRunDailyDigest();
      expect(n).toBe(1);
      writeFileSync(config, JSON.stringify({ maintenance: { daily_digest_enabled: false } }));
      await maybeRunDailyDigest();
      writeFileSync(config, JSON.stringify({ maintenance: "x" }));
      await maybeRunDailyDigest();
      expect(n).toBe(1);
      writeFileSync(config, JSON.stringify({ maintenance: { daily_digest_enabled: true } }));
      inscrireDigest(() => {
        throw new Error("rapport");
      });
      lignesJournal.length = 0;
      await maybeRunDailyDigest(journalMuet);
      expect(lignesJournal.some((l) => l.includes("digest quotidien non généré : rapport"))).toBe(true);
    } finally {
      restaurer();
    }
  });

  it("boucle : une passe par jour après MAINTENANCE_HOUR, rien si un autre process entretient, arrêt immédiat", async () => {
    const controle = new AbortController();
    let date = new Date(2026, 9, 9, 5, 0, 0);
    let passes = 0;
    inscrirePurge("action_cache", () => (passes++, 0));
    const fin = boucleEntretien({
      base: t.base,
      journal: journalMuet,
      arret: controle.signal,
      tickMs: 5,
      maintenant: () => date,
    });
    const attendre = (ms: number) => new Promise((r) => setTimeout(r, ms));
    await attendre(40);
    expect(passes).toBe(0);
    date = new Date(2026, 9, 9, 6, 0, 0);
    await attendre(40);
    expect(passes).toBe(1);
    date = new Date(2026, 9, 10, 7, 0, 0);
    await attendre(40);
    expect(passes).toBe(2);
    controle.abort();
    await fin;
    const c2 = new AbortController();
    const fin2 = boucleEntretien({
      base: t.base,
      journal: journalMuet,
      arret: c2.signal,
      tickMs: 5,
      leader: () => false,
    });
    await attendre(30);
    c2.abort();
    await fin2;
    expect(passes).toBe(2);
  });
});
