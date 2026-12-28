// SPDX-License-Identifier: MIT
/** apps/core/test/routines/goldens-runs.test.ts — goldens `runs_routine_*` ("runs" harness, editor_routine_runs table) replayed on the store, SQLite and PostgreSQL, logical clock T0 + a. */
import { readdirSync, readFileSync } from "node:fs";

import { createUser } from "@elpis/auth";
import type { Dict } from "@elpis/common";
import type { RoutineRunReason } from "@elpis/contracts";
import { initDb } from "@elpis/db";
import type { Base } from "@elpis/db";
import { ouvrirBaseDeTest, PG_DE_TEST } from "@elpis/db/test";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createRoutine,
  heartbeatRun,
  insertSkippedRun,
  markRunCancelled,
  markRunError,
  markRunOk,
  markRunSkipped,
  purgeRoutineRuns,
  reconcileOrphans,
} from "../../src/routines/store";
import { admitRun } from "./admit-run";

const ROOT = new URL("../../../../tests/goldens/", import.meta.url);
const T0 = 1_700_000_000;
const ENGINES = PG_DE_TEST ? (["sqlite", "postgres"] as const) : (["sqlite"] as const);
const NAMES = readdirSync(ROOT)
  .filter((f) => /^runs_routine_.+\.json$/u.test(f))
  .map((f) => f.slice(0, -5))
  .sort();

type Operation = { a: number } & Record<string, Dict>;

/** Instant relative to T0, to the thousandth. */
function relative(v: unknown): unknown {
  if (v === null || v === undefined) return null;
  return Math.round((Number(v) - T0) * 1000) / 1000;
}

async function snapshotTable(base: Base, names: Map<number, string>): Promise<Dict[]> {
  const rows = await base.all("SELECT * FROM editor_routine_runs ORDER BY id");
  return rows.map((r) => {
    const d: Dict = { ...r };
    d["routine_id"] = names.get(Number(r["routine_id"])) ?? r["routine_id"];
    for (const k of ["started_at", "ended_at", "heartbeat_at"]) d[k] = relative(r[k]);
    d["files"] = JSON.parse(typeof r["files"] === "string" && r["files"] ? r["files"] : "[]") as unknown;
    return d;
  });
}

/** `running` runs of the routine; with `freshAfterS`, those with a fresh heartbeat only (the harness's `compter`). */
async function countRunning(base: Base, routineId: number, freshAfterS: number | null): Promise<number> {
  const fresh = freshAfterS === null ? "" : " AND heartbeat_at >= ?";
  const params = freshAfterS === null ? [routineId] : [routineId, Date.now() / 1000 - freshAfterS];
  const row = await base.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM editor_routine_runs WHERE routine_id=? AND status='running'${fresh}`,
    params,
  );
  return Number(row?.n ?? 0);
}

async function finish(base: Base, c: Dict): Promise<boolean> {
  const run = Number(c["run"]);
  const duration = Number(c["duree_ms"] ?? 0);
  const report = {
    durationMs: duration,
    inputTokens: Number(c["jetons_entree"] ?? 0),
    outputTokens: Number(c["jetons_sortie"] ?? 0),
    summary: String(c["resume"] ?? ""),
    files: (c["fichiers"] as unknown[] | undefined) ?? null,
  };
  if (c["statut"] === "ok")
    return markRunOk(base, run, { ...report, toolLimitReached: c["plafond_outils"] === true });
  if (c["statut"] === "error")
    return markRunError(base, run, { ...report, error: String(c["erreur"] ?? "") });
  if (c["statut"] === "skipped")
    return markRunSkipped(base, run, { reason: c["raison"] as RoutineRunReason, durationMs: duration });
  return markRunCancelled(base, run, duration);
}

async function replay(base: Base, inputs: Dict): Promise<Dict[]> {
  vi.setSystemTime(T0 * 1000);
  const ids = new Map<string, number>();
  const accounts = new Map<string, number>();
  for (const r of inputs["routines"] as Dict[]) {
    const key = String(r["cle"]);
    ids.set(
      key,
      await createRoutine(base, Number(r["compte"]), {
        name: key,
        cron_expr: "* * * * *",
        model: null,
        system_prompt: "",
        task_prompt: "tâche",
        mcp_servers: [],
        runs_keep: r["runs_keep"] ?? 0,
      }),
    );
    accounts.set(key, Number(r["compte"]));
  }
  const names = new Map([...ids].map(([key, id]) => [id, key]));
  const steps: Dict[] = [];
  for (const o of inputs["operations"] as Operation[]) {
    vi.setSystemTime((T0 + o.a) * 1000);
    const [name, c] = Object.entries(o).find(([k]) => k !== "a") as [string, Dict];
    const routine = (): number => ids.get(String(c["routine"])) ?? 0;
    const account = (): number => accounts.get(String(c["routine"])) ?? 0;
    let returned: unknown;
    if (name === "admettre")
      returned = await admitRun(base, routine(), account(), {
        trigger: String(c["declencheur"]),
        cap: Number(c["plafond"]),
        workerBootId: String(c["boot"]),
        ...(c["chevauchement_s"] === undefined ? {} : { freshAfterS: Number(c["chevauchement_s"]) }),
      });
    else if (name === "ignorer")
      returned = await insertSkippedRun(base, routine(), account(), {
        trigger: String(c["declencheur"]),
        reason: c["raison"] as RoutineRunReason,
      });
    else if (name === "battement") returned = await heartbeatRun(base, Number(c["run"]));
    else if (name === "terminer") returned = await finish(base, c);
    else if (name === "reconcilier") returned = await reconcileOrphans(base, Number(c["perime_s"]));
    else if (name === "purger") returned = await purgeRoutineRuns(base, Number(c["jours"]));
    else if (name === "compter")
      returned = await countRunning(
        base,
        routine(),
        c["frais_s"] === undefined ? null : Number(c["frais_s"]),
      );
    else throw new Error(`unknown operation: ${name}`);
    steps.push({ a: o.a, op: name, rendu: returned, table: await snapshotTable(base, names) });
  }
  return steps;
}

afterEach(() => {
  vi.useRealTimers();
});

describe.each(ENGINES)("goldens runs_routine_* (%s)", (engine) => {
  it("au moins deux goldens du harnais", () => expect(NAMES.length).toBeGreaterThanOrEqual(2));

  it.each(NAMES)("%s : chaque étape, valeur rendue et table identiques", async (name) => {
    const golden = JSON.parse(readFileSync(new URL(`${name}.json`, ROOT), "utf-8")) as Dict;
    const inputs = golden["entrees"] as Dict;
    expect(inputs["harnais"]).toBe("runs");
    expect(inputs["table"]).toBe("routine");
    vi.useFakeTimers({ toFake: ["Date"] });
    const t = ouvrirBaseDeTest(engine);
    try {
      await initDb(t.base);
      expect([
        await createUser(t.base, "alice", "pw-alice-12"),
        await createUser(t.base, "bob", "pw-bob-123"),
      ]).toEqual([1, 2]);
      const steps = await replay(t.base, inputs);
      expect(JSON.parse(JSON.stringify(steps))).toStrictEqual(golden["etapes"]);
    } finally {
      vi.useRealTimers();
      await t.fermer();
    }
  });
});
