// SPDX-License-Identifier: MIT
/** apps/core/test/routines/magasin.test.ts — magasin des routines (tests/db/test_routines_db.py et parties magasin des tests de routes) : cloisonnement, admission atomique entre connexions, garde par minute, transitions gardées, rétention, récap, dédup. */
import { randomBytes } from "node:crypto";
import { initialiserBase, ouvrirBase } from "@elpis/db";
import type { Base } from "@elpis/db";
import { ouvrirBaseDeTest, PG_DE_TEST } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { configurerCoffre } from "@elpis/security";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createNotification, listNotifications } from "../../src/notifications/stockage";
import type { ChampsRoutine } from "../../src/routines/magasin";
import {
  admitAndInsertRun,
  claimMinuteFire,
  countRunningForRoutine,
  createRoutine,
  deleteRoutine,
  forgetWebhookDelivery,
  getRoutine,
  getRoutineWebhookSecret,
  getRun,
  heartbeatRun,
  insertSkippedRun,
  listChainedRoutines,
  listEnabledRoutines,
  listRoutines,
  listRuns,
  markRunCancelled,
  markRunError,
  markRunOk,
  markRunSkipped,
  purgeRoutineRuns,
  purgeWebhookDeliveries,
  reconcileOrphans,
  recordWebhookDelivery,
  routineNotificationTitle,
  setRoutineEnabled,
  setRoutineWebhook,
  updateRoutine,
} from "../../src/routines/magasin";
import { KEEP_MAX } from "../../src/routines/rows-schema";

/** Clé du coffre de l'essai (secrets de webhook chiffrés), jamais celle du système. */
configurerCoffre({
  cleEnv: randomBytes(32).toString("base64"),
  systeme: "/nonexistent/vault.key",
  repli: "/nonexistent/.vault.key",
});

const MOTEURS = PG_DE_TEST ? (["sqlite", "postgres"] as const) : (["sqlite"] as const);

function routine(nom = "r1", sur: Partial<ChampsRoutine> = {}): ChampsRoutine {
  return {
    name: nom,
    cron_expr: "* * * * *",
    model: null,
    system_prompt: "",
    task_prompt: "do it",
    mcp_servers: [],
    ...sur,
  };
}

async function run(base: Base, rid: number, statut = "ok"): Promise<number> {
  const id = await admitAndInsertRun(base, rid, 1, { trigger: "schedule", cap: 10, workerBootId: "t" });
  if (id === null) throw new Error("admission refusée");
  if (statut === "ok") expect(await markRunOk(base, id, { summary: "s" })).toBe(true);
  else if (statut === "error") expect(await markRunError(base, id, { error: "e" })).toBe(true);
  else if (statut === "cancelled") expect(await markRunCancelled(base, id)).toBe(true);
  else if (statut === "skipped") expect(await markRunSkipped(base, id, { reason: "r" })).toBe(true);
  vi.setSystemTime(Date.now() + 2);
  return id;
}

describe.each(MOTEURS)("magasin des routines (%s)", (moteur) => {
  let t: BaseDeTest;
  let b: Base;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_800_000_000_000);
    t = ouvrirBaseDeTest(moteur);
    b = t.base;
    await initialiserBase(b);
    for (const nom of ["alice", "bob"])
      await b.run("INSERT INTO users(username, pass_salt, pass_hash, created_at) VALUES (?, 's', 'h', 0)", [
        nom,
      ]);
  });

  afterEach(async () => {
    vi.useRealTimers();
    await t.fermer();
  });

  it("secrets MCP retirés à la création, cloisonnement par propriétaire", async () => {
    const rid = await createRoutine(
      b,
      1,
      routine("s", {
        mcp_servers: [
          {
            type: "sse",
            name: "x",
            url: "http://h",
            auth: "Bearer S",
            headers: { k: "v" },
            filter_categories: ["a"],
          },
        ],
      }),
    );
    expect((await getRoutine(b, rid, 1))?.["mcp_snapshot"]).toEqual([
      { type: "sse", name: "x", url: "http://h", filter_categories: ["a"] },
    ]);
    expect(await getRoutine(b, rid, 2)).toBeNull();
    expect(await updateRoutine(b, rid, 2, { name: "hacked" })).toBe(false);
    expect(await setRoutineEnabled(b, rid, 2, false)).toBe(false);
    expect(await deleteRoutine(b, rid, 2)).toBe(false);
    expect(await updateRoutine(b, rid, 1, { name: "renamed" })).toBe(true);
    expect((await getRoutine(b, rid, 1))?.["name"]).toBe("renamed");
  });

  it("admission : plafond par compte atomique (requêtes concurrentes), id distincts, place rendue à la fin d'un run", async () => {
    const rid = await createRoutine(b, 1, routine());
    const ids = await Promise.all(
      Array.from({ length: 12 }, () =>
        admitAndInsertRun(b, rid, 1, { trigger: "schedule", cap: 5, workerBootId: "t" }),
      ),
    );
    const admis = ids.filter((i) => i !== null);
    expect([admis.length, new Set(admis).size]).toEqual([5, 5]);
    expect(await admitAndInsertRun(b, rid, 1, { trigger: "schedule", cap: 5, workerBootId: "t" })).toBeNull();
    const r2 = await createRoutine(b, 2, routine("r2"));
    expect(
      await admitAndInsertRun(b, r2, 2, { trigger: "schedule", cap: 1, workerBootId: "t" }),
    ).not.toBeNull();
    expect(await markRunOk(b, admis[0] as number, { outputTokens: 3, summary: "ok" })).toBe(true);
    expect(
      await admitAndInsertRun(b, rid, 1, { trigger: "schedule", cap: 5, workerBootId: "t" }),
    ).not.toBeNull();
  });

  it("garde anti-chevauchement dans la transaction d'admission (F10) ; sans elle, le plafond seul", async () => {
    const rid = await createRoutine(b, 1, routine());
    const a = { trigger: "manual", cap: 10, workerBootId: "t", overlapFreshAfterS: 300 };
    expect(await admitAndInsertRun(b, rid, 1, a)).toBeTypeOf("number");
    expect(await admitAndInsertRun(b, rid, 1, a)).toBeNull();
    expect(await admitAndInsertRun(b, rid, 1, { ...a, overlapFreshAfterS: null })).toBeTypeOf("number");
    vi.setSystemTime(Date.now() + 301_000);
    expect(await admitAndInsertRun(b, rid, 1, a)).toBeTypeOf("number");
    expect(await countRunningForRoutine(b, rid)).toBe(3);
    expect(await countRunningForRoutine(b, rid, 300)).toBe(1);
  });

  it("garde par minute : une seule prise par routine et par minute", async () => {
    const rid = await createRoutine(b, 1, routine());
    expect(await claimMinuteFire(b, rid, "2026-06-04T10:00")).toBe(true);
    expect(await claimMinuteFire(b, rid, "2026-06-04T10:00")).toBe(false);
    expect(await claimMinuteFire(b, rid, "2026-06-04T10:01")).toBe(true);
    expect(await claimMinuteFire(b, 9999, "2026-06-04T10:02")).toBe(false);
  });

  it("transitions gardées WHERE status='running', orphelins réconciliés par battement", async () => {
    const rid = await createRoutine(b, 1, routine());
    const perime = await admitAndInsertRun(b, rid, 1, { trigger: "schedule", cap: 5, workerBootId: "t" });
    vi.setSystemTime(Date.now() + 400_000);
    const frais = await admitAndInsertRun(b, rid, 1, { trigger: "schedule", cap: 5, workerBootId: "t" });
    expect(await reconcileOrphans(b, 300)).toBe(1);
    const statuts = Object.fromEntries((await listRuns(b, rid, 1)).map((r) => [r["id"], r["status"]]));
    expect(statuts).toEqual({ [String(perime)]: "orphaned", [String(frais)]: "running" });
    expect(await markRunOk(b, perime as number, { summary: "x" })).toBe(false);
    expect(await markRunOk(b, frais as number, { summary: "done" })).toBe(true);
    expect(await markRunOk(b, frais as number, { summary: "again" })).toBe(false);
    expect(await markRunCancelled(b, frais as number)).toBe(false);
    expect(await heartbeatRun(b, frais as number)).toBe(false);
  });

  it("annulation et requalification en skipped : statuts dédiés, propriétaire seul", async () => {
    const rid = await createRoutine(b, 1, routine());
    const id = await admitAndInsertRun(b, rid, 1, { trigger: "manual", cap: 10, workerBootId: "t" });
    expect(await markRunCancelled(b, id as number, 1234)).toBe(true);
    const r = await getRun(b, id as number, 1);
    expect([r?.["status"], r?.["duration_ms"], r?.["ended_at"] !== null]).toEqual(["cancelled", 1234, true]);
    expect(await getRun(b, id as number, 2)).toBeNull();
    const id2 = await admitAndInsertRun(b, rid, 1, { trigger: "manual", cap: 10, workerBootId: "t" });
    expect(await markRunSkipped(b, id2 as number, { reason: "routine désactivée avant démarrage" })).toBe(
      true,
    );
    expect((await getRun(b, id2 as number, 1))?.["error"]).toBe("routine désactivée avant démarrage");
    expect(await markRunSkipped(b, id2 as number, { reason: "x" })).toBe(false);
  });

  it("échec avec bilan conservé ; échec sans bilan compatible", async () => {
    const rid = await createRoutine(b, 1, routine());
    const id = await admitAndInsertRun(b, rid, 1, { trigger: "manual", cap: 10, workerBootId: "b" });
    expect(
      await markRunError(b, id as number, {
        error: "génération interrompue",
        durationMs: 1234,
        summary: "travail partiel",
        inputTokens: 40,
        outputTokens: 12,
        files: ["/work/a.txt"],
      }),
    ).toBe(true);
    const r = await getRun(b, id as number, 1);
    expect([r?.["status"], r?.["summary"], r?.["input_tokens"], r?.["output_tokens"], r?.["files"]]).toEqual([
      "error",
      "travail partiel",
      40,
      12,
      ["/work/a.txt"],
    ]);
    const id2 = await admitAndInsertRun(b, rid, 1, { trigger: "manual", cap: 10, workerBootId: "b" });
    expect(await markRunError(b, id2 as number, { error: "boum" })).toBe(true);
    expect([
      (await getRun(b, id2 as number, 1))?.["error"],
      (await getRun(b, id2 as number, 1))?.["summary"],
    ]).toEqual(["boum", ""]);
  });

  it("fichiers d'un run : liste décodée, dédupliquée, bornée ; [] par défaut", async () => {
    const rid = await createRoutine(b, 1, routine());
    const id = await admitAndInsertRun(b, rid, 1, { trigger: "manual", cap: 10, workerBootId: "b" });
    await markRunOk(b, id as number, {
      summary: "ok",
      files: ["/work/a.md", " /work/a.md ", "", "/work/b.md"],
    });
    const id2 = await admitAndInsertRun(b, rid, 1, { trigger: "manual", cap: 10, workerBootId: "b" });
    await markRunOk(b, id2 as number, { summary: "sans fichier" });
    const parId = Object.fromEntries((await listRuns(b, rid, 1)).map((r) => [r["id"], r["files"]]));
    expect(parId).toEqual({ [String(id)]: ["/work/a.md", "/work/b.md"], [String(id2)]: [] });
    await b.run("UPDATE editor_routine_runs SET files='{' WHERE id=?", [id as number]);
    expect((await listRuns(b, rid, 1)).find((r) => r["id"] === id)?.["files"]).toEqual([]);
  });

  it("pagination du journal : borne et ordre (départ puis id décroissants), cloisonnée", async () => {
    const rid = await createRoutine(b, 1, routine());
    const ids: number[] = [];
    for (let i = 0; i < 4; i++) ids.push(await run(b, rid));
    expect((await listRuns(b, rid, 1)).map((r) => r["id"])).toEqual([...ids].reverse());
    expect((await listRuns(b, rid, 1, { limit: 2, offset: 1 })).map((r) => r["id"])).toEqual([
      ids[2],
      ids[1],
    ]);
    expect((await listRuns(b, rid, 1, { limit: 0 })).length).toBe(4);
    expect((await listRuns(b, rid, 1, { limit: -5 })).length).toBe(1);
    expect(await listRuns(b, rid, 2)).toEqual([]);
  });

  it("skills : désinfectés à la création, PUT absent inchangé, [] vide", async () => {
    const rid = await createRoutine(
      b,
      1,
      routine("s", { skills: ["jenkins/deploy", " veille ", "jenkins/deploy", "", 42, null] }),
    );
    expect((await getRoutine(b, rid, 1))?.["skills"]).toEqual(["jenkins/deploy", "veille"]);
    expect(await updateRoutine(b, rid, 1, { skills: [] })).toBe(true);
    expect((await getRoutine(b, rid, 1))?.["skills"]).toEqual([]);
    expect(await updateRoutine(b, rid, 1, { skills: ["x"], name: "n2" })).toBe(true);
    expect(await updateRoutine(b, rid, 1, { name: "n3" })).toBe(true);
    expect((await getRoutine(b, rid, 1))?.["skills"]).toEqual(["x"]);
  });

  it("champs nullables écrits à NULL, absents inchangés ; aucun champ = existence", async () => {
    const rid = await createRoutine(b, 1, routine("m", { model: "qwen", trigger_after_id: null }));
    expect(await updateRoutine(b, rid, 1, { model: null, name: null })).toBe(true);
    const r = await getRoutine(b, rid, 1);
    expect([r?.["model"], r?.["name"]]).toEqual([null, "m"]);
    expect(await updateRoutine(b, rid, 1, {})).toBe(true);
    expect(await updateRoutine(b, 999999, 1, {})).toBe(false);
    expect(await updateRoutine(b, rid, 1, { agents_enabled: true })).toBe(true);
    expect((await getRoutine(b, rid, 1))?.["agents_enabled"]).toBe(false);
  });

  it("historique par routine : défauts, normalisation, création", async () => {
    const rid = await createRoutine(b, 1, routine());
    const h = async (id: number): Promise<unknown[]> => {
      const r = await getRoutine(b, id, 1);
      return [r?.["runs_keep"], r?.["notify_on"], r?.["notify_keep"]];
    };
    expect(await h(rid)).toEqual([0, "all", 0]);
    await updateRoutine(b, rid, 1, { runs_keep: 25, notify_on: "ERROR", notify_keep: 3 });
    expect(await h(rid)).toEqual([25, "error", 3]);
    await updateRoutine(b, rid, 1, { runs_keep: 99999, notify_on: "maybe", notify_keep: -4 });
    expect(await h(rid)).toEqual([KEEP_MAX, "all", 0]);
    await updateRoutine(b, rid, 1, { runs_keep: true, notify_keep: 12 });
    expect((await h(rid)).filter((_v, i) => i !== 1)).toEqual([0, 12]);
    const rid2 = await createRoutine(b, 1, routine("h", { runs_keep: 2, notify_on: "none", notify_keep: 1 }));
    expect(await h(rid2)).toEqual([2, "none", 1]);
    expect(Object.fromEntries((await listEnabledRoutines(b)).map((x) => [x["id"], x["runs_keep"]]))).toEqual({
      [String(rid)]: 0,
      [String(rid2)]: 2,
    });
  });

  it("runs_keep : toutes les transitions terminales l'appliquent ; un run vivant n'est ni compté ni supprimé ; par routine", async () => {
    const a = await createRoutine(b, 1, routine("A"));
    const c = await createRoutine(b, 1, routine("B"));
    await updateRoutine(b, a, 1, { runs_keep: 1 });
    await run(b, a, "ok");
    let dernier = await run(b, a, "error");
    expect((await listRuns(b, a, 1)).map((r) => r["id"])).toEqual([dernier]);
    dernier = await run(b, a, "cancelled");
    expect((await listRuns(b, a, 1)).map((r) => r["id"])).toEqual([dernier]);
    dernier = await run(b, a, "skipped");
    expect((await listRuns(b, a, 1)).map((r) => r["id"])).toEqual([dernier]);
    dernier = await insertSkippedRun(b, a, 1, { trigger: "schedule", reason: "cap" });
    expect((await listRuns(b, a, 1)).map((r) => r["id"])).toEqual([dernier]);
    const vivant = await admitAndInsertRun(b, a, 1, { trigger: "manual", cap: 10, workerBootId: "t" });
    vi.setSystemTime(Date.now() + 2);
    const saute = await insertSkippedRun(b, a, 1, { trigger: "schedule", reason: "cap" });
    expect(Object.fromEntries((await listRuns(b, a, 1)).map((r) => [r["id"], r["status"]]))).toEqual({
      [String(vivant)]: "running",
      [String(saute)]: "skipped",
    });
    expect(await markRunOk(b, vivant as number, { summary: "fin" })).toBe(true);
    expect((await listRuns(b, a, 1)).map((r) => r["id"])).toEqual([saute]);
    for (let i = 0; i < 3; i++) await run(b, c);
    expect((await listRuns(b, c, 1)).length).toBe(3);
  });

  it("suppression : runs en cascade, pointeurs d'aval, dédup et récap de la routine ; renommage : titres réécrits", async () => {
    const a = await createRoutine(b, 1, routine("Veille"));
    const c = await createRoutine(b, 1, routine("Backup", { cron_expr: "", trigger_after_id: a }));
    await admitAndInsertRun(b, a, 1, { trigger: "schedule", cap: 5, workerBootId: "t" });
    expect(await recordWebhookDelivery(b, "d-1", a)).toBe(true);
    await createNotification(
      b,
      1,
      "routine_ok",
      routineNotificationTitle("Veille", a, true),
      "corps 1",
      "routine",
      a,
    );
    await createNotification(
      b,
      1,
      "routine_error",
      routineNotificationTitle("Veille", a, false),
      "",
      "routine",
      a,
    );
    await createNotification(
      b,
      1,
      "routine_ok",
      routineNotificationTitle("Backup", c, true),
      "",
      "routine",
      c,
    );
    await createNotification(b, 2, "routine_ok", "Routine « X » terminée", "", "routine", a);
    expect(await updateRoutine(b, a, 1, { name: "Veille v2" })).toBe(true);
    const titres = async (): Promise<string[]> =>
      (await listNotifications(b, 1, 50)).map((n) => String(n["title"])).sort();
    expect(await titres()).toEqual([
      "Routine « Backup » terminée",
      "Routine « Veille v2 » en échec",
      "Routine « Veille v2 » terminée",
    ]);
    expect(await updateRoutine(b, a, 1, { task_prompt: "autre" })).toBe(true);
    expect(await deleteRoutine(b, a, 1)).toBe(true);
    expect(await getRoutine(b, a, 1)).toBeNull();
    expect(await listRuns(b, a, 1)).toEqual([]);
    expect((await getRoutine(b, c, 1))?.["trigger_after_id"]).toBeNull();
    expect(await recordWebhookDelivery(b, "d-1", a)).toBe(true);
    expect(await titres()).toEqual(["Routine « Backup » terminée"]);
    expect((await listNotifications(b, 2, 50)).map((n) => n["title"])).toEqual(["Routine « X » terminée"]);
  });

  it("webhook : secret jamais rendu, rotation, dédup des livraisons purgée au TTL, retrait ciblé", async () => {
    const rid = await createRoutine(b, 1, routine());
    expect(await setRoutineWebhook(b, rid, 1, {})).toBe(false);
    expect(await setRoutineWebhook(b, rid, 1, { enabled: true, secret: "s3cr3t" })).toBe(true);
    expect(await setRoutineWebhook(b, rid, 2, { enabled: false })).toBe(false);
    const r = await getRoutine(b, rid, 1);
    expect([
      r?.["webhook_enabled"],
      r?.["webhook_has_secret"],
      Object.hasOwn(r ?? {}, "webhook_secret"),
    ]).toEqual([true, true, false]);
    expect(await getRoutineWebhookSecret(b, rid)).toBe("s3cr3t");
    expect(await getRoutineWebhookSecret(b, 9999)).toBeNull();
    expect(
      await setRoutineWebhook(b, rid, 1, { filter: { events: ["push"], branch: "main", repo: "" } }),
    ).toBe(true);
    expect((await getRoutine(b, rid, 1))?.["webhook_filter"]).toEqual({
      events: ["push"],
      branch: "main",
      repo: "",
    });
    expect(await recordWebhookDelivery(b, "shared-id", 1)).toBe(true);
    expect(await recordWebhookDelivery(b, "shared-id", 2)).toBe(true);
    expect(await recordWebhookDelivery(b, "shared-id", 1)).toBe(false);
    expect(await forgetWebhookDelivery(b, "shared-id", 1)).toBe(true);
    expect(await recordWebhookDelivery(b, "shared-id", 1)).toBe(true);
    expect(await recordWebhookDelivery(b, "shared-id", 2)).toBe(false);
    expect(await forgetWebhookDelivery(b, "jamais-vue", 99)).toBe(false);
    vi.setSystemTime(Date.now() + 86_401_000);
    expect(await recordWebhookDelivery(b, "shared-id", 2)).toBe(true);
    vi.setSystemTime(Date.now() + 86_401_000);
    expect(await purgeWebhookDeliveries(b)).toBe(1);
    expect(await recordWebhookDelivery(b, "x".repeat(200), 1)).toBe(true);
    expect(await recordWebhookDelivery(b, "x".repeat(150), 1)).toBe(false);
  });

  it("purges : runs terminés anciens seulement ; rétention nulle sans effet", async () => {
    const rid = await createRoutine(b, 1, routine());
    await run(b, rid);
    const vivant = await admitAndInsertRun(b, rid, 1, { trigger: "manual", cap: 10, workerBootId: "t" });
    vi.setSystemTime(Date.now() + 200 * 86_400_000);
    await run(b, rid);
    expect(await purgeRoutineRuns(b, 0)).toBe(0);
    expect(await purgeRoutineRuns(b, 180)).toBe(1);
    expect((await listRuns(b, rid, 1)).map((r) => r["status"]).sort()).toEqual(["ok", "running"]);
    expect(vivant).not.toBeNull();
  });

  it("routines avales : actives seulement, pointant la routine amont", async () => {
    const a = await createRoutine(b, 1, routine("A"));
    const c = await createRoutine(b, 1, routine("B", { trigger_after_id: a, trigger_after_on: "error" }));
    await createRoutine(b, 1, routine("C", { trigger_after_id: a, enabled: false }));
    await createRoutine(b, 1, routine("D", { trigger_after_on: "bizarre" }));
    const aval = await listChainedRoutines(b, a);
    expect(aval.map((r) => [r["id"], r["trigger_after_on"]])).toEqual([[c, "error"]]);
    expect((await listRoutines(b, 1)).find((r) => r["name"] === "D")?.["trigger_after_on"]).toBe("ok");
  });

  it("liste : dernier run (départ puis id) et runs en cours par routine, sans N+1", async () => {
    const a = await createRoutine(b, 1, routine("A"));
    vi.setSystemTime(Date.now() + 1000);
    const c = await createRoutine(b, 1, routine("B"));
    const premier = await admitAndInsertRun(b, a, 1, { trigger: "manual", cap: 10, workerBootId: "t" });
    const second = await insertSkippedRun(b, a, 1, { trigger: "schedule", reason: "cap" });
    const items = await listRoutines(b, 1);
    expect(items.map((r) => r["id"])).toEqual([c, a]);
    const A = items[1];
    expect([A?.last_run?.status, A?.running_count]).toEqual(["skipped", 1]);
    expect(Object.keys(A?.last_run ?? {})).toEqual([
      "routine_id",
      "status",
      "started_at",
      "ended_at",
      "duration_ms",
    ]);
    expect([items[0]?.last_run, items[0]?.running_count]).toEqual([null, 0]);
    expect([premier, second].every((x) => typeof x === "number")).toBe(true);
    expect(await listRoutines(b, 2)).toEqual([]);
  });

  it("suppression du compte : ses routines partent avec lui (cascade)", async () => {
    await createRoutine(b, 2, routine("r"));
    expect((await listEnabledRoutines(b)).length).toBe(1);
    await b.run("DELETE FROM users WHERE id=2");
    expect(await listEnabledRoutines(b)).toEqual([]);
  });
});

describe("admission entre deux process (deux connexions SQLite sur le même fichier)", () => {
  it("le plafond tient entre connexions concurrentes", async () => {
    const t = ouvrirBaseDeTest("sqlite");
    const autre = ouvrirBase({ backend: "sqlite", path: t.emplacement, lockTimeoutMs: 5000 });
    try {
      await initialiserBase(t.base);
      await t.base.run(
        "INSERT INTO users(username, pass_salt, pass_hash, created_at) VALUES ('alice', 's', 'h', 0)",
      );
      const rid = await createRoutine(t.base, 1, routine());
      const a = { trigger: "webhook", cap: 3, workerBootId: "w" };
      const ids = await Promise.all(
        Array.from({ length: 10 }, (_v, i) => admitAndInsertRun(i % 2 ? autre : t.base, rid, 1, a)),
      );
      expect(ids.filter((x) => x !== null).length).toBe(3);
    } finally {
      await autre.fermer();
      await t.fermer();
    }
  });
});
