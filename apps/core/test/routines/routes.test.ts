// SPDX-License-Identifier: MIT
/** apps/core/test/routines/routes.test.ts — routes /api/routines replayed step by step against the recording: validations, isolation, immediate run, stop, webhook trigger; secret never read back. */
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { HttpError } from "@elpis/common";
import { reinitialiserCaches, surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest, PG_DE_TEST } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import type { FastifyInstance } from "fastify";
import { configurerCoffre } from "@elpis/security";
import { afterEach, describe, expect, it, vi } from "vitest";

import { installerPortsSkills } from "../../src/skills/routes";
import { createRoutinesFamily, webhookFilter } from "../../src/routines/routes";
import { validateHistory } from "../../src/routines/validation";
import { brancherLlm } from "../../src/llm/branchement";
import { Scheduler } from "../../src/routines/scheduler";
import { getRoutineInternal } from "../../src/routines/store";
import type { Routine } from "../../src/routines/rows-schema";
import { useRoutinesPolicy } from "./policy-config";
import { invalidateSkillsScanCache } from "../../src/skills/bibliotheque";
import { appTest } from "../aides";
import { ecrireArbre, poserEnv } from "../skills/arbre";

/** Vault key of the test (encrypted webhook secrets), never the system's. */
configurerCoffre({
  cleEnv: randomBytes(32).toString("base64"),
  systeme: "/nonexistent/vault.key",
  repli: "/nonexistent/.vault.key",
});

type Step = [string | null, string, string | number, string | null];

const V = JSON.parse(readFileSync(new URL("../vecteurs/routes-routines.json", import.meta.url), "utf-8")) as {
  comptes: [string, number][];
  global: Record<string, string>;
  perso_bob: Record<string, string>;
  sql: [string, unknown[]][];
  t0: number;
  pas: number;
  cap: number;
  boot_id: string;
  etapes: Step[];
  ids: Record<string, number>;
  reponses: { statut: number; corps: string }[];
  annules: [number, string][];
};

const ENGINES = PG_DE_TEST ? (["sqlite", "postgres"] as const) : (["sqlite"] as const);
const TOKEN = "5ec2e7".repeat(10) + "abcd";

const gardes = {
  session: (req: { headers: Record<string, unknown>; utilisateur?: unknown }) => {
    const uid = req.headers["x-uid"];
    if (!uid) throw new HttpError(401, "not logged in");
    req.utilisateur = { id: Number(uid), username: null };
  },
};

const fakeLeader = { held: false, tryAcquire: async () => false, release: async () => undefined };

interface Bench {
  app: FastifyInstance;
  base: BaseDeTest["base"];
  scheduler: Scheduler;
  close: () => Promise<void>;
}

/** Accounts, connectors, policy and skills recorded; startup ports set as in `composer`. */
async function setUpBench(engine: "sqlite" | "postgres"): Promise<Bench> {
  const t: BaseDeTest = ouvrirBaseDeTest(engine);
  await initialiserBase(t.base);
  for (const [name, admin] of V.comptes)
    await t.base.run(
      "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES(?,?,?,?,?)",
      [name, "s", "h", 0, admin],
    );
  for (const [sql, params] of V.sql) await t.base.run(sql, params as never[]);
  const root = mkdtempSync(join(tmpdir(), "elpis-routines-routes-"));
  await ecrireArbre(join(root, "global"), V.global);
  await ecrireArbre(join(root, "user_skills", "bob"), V.perso_bob);
  const restoreEnv = poserEnv({
    APP_SKILLS_DIR: join(root, "global"),
    SKILLS_LOCK_PATH: join(root, ".skills_write.lock"),
    ELPIS_ENGINE_ACCESS_DIR: join(root, "acces"),
  });
  const restoreConfig = surchargerConfig({
    USER_SKILLS_DIR: join(root, "user_skills"),
    SANDBOX_DIR: join(root, "sb"),
  });
  reinitialiserCaches();
  invalidateSkillsScanCache();
  installerPortsSkills(t.base);
  brancherLlm(t.base);
  const scheduler = new Scheduler({ base: t.base, leader: fakeLeader, bootId: V.boot_id });
  const app = await appTest({
    familles: [createRoutinesFamily({ base: t.base, scheduler, secretToken: () => TOKEN })],
    gardes,
  });
  return {
    app,
    base: t.base,
    scheduler,
    close: async () => {
      await app.close();
      restoreConfig();
      restoreEnv();
      invalidateSkillsScanCache();
      await t.fermer();
      rmSync(root, { recursive: true, force: true });
    },
  };
}

let restorePolicy: () => void = () => undefined;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  restorePolicy();
  restorePolicy = () => undefined;
});

describe.each(ENGINES)("routes des routines rejouées (%s)", (engine) => {
  it("réponses enregistrées étape par étape, arrêt signalé au run, secret jamais relu", async () => {
    const bench = await setUpBench(engine);
    try {
      restorePolicy = useRoutinesPolicy({ slots_per_account: V.cap });
      const launched = vi.spyOn(bench.scheduler, "executeRun").mockResolvedValue(undefined);
      vi.useFakeTimers({ toFake: ["Date"] });
      let jump = 0;
      for (const [i, [name, method, path, body]] of V.etapes.entries()) {
        if (method === "AVANCER") {
          jump += path as number;
          continue;
        }
        vi.setSystemTime((V.t0 + V.pas * i + jump) * 1000);
        const headers: Record<string, string> = name ? { "x-uid": String(V.ids[name]) } : {};
        if (body !== null) headers["content-type"] = "application/json";
        const r = await bench.app.inject({
          method: method as "GET",
          url: path as string,
          headers: headers,
          ...(body === null ? {} : { payload: Buffer.from(body, "utf8") }),
        });
        const label = `étape ${i} : ${method} ${String(path)}`;
        if (!String(path).endsWith("/webhook/rotate")) expect(r.body, label).not.toContain(TOKEN);
        expect({ statut: r.statusCode, corps: r.body.replaceAll(TOKEN, "<secret>") }, label).toEqual(
          V.reponses[i],
        );
      }
      expect(launched.mock.calls.map((c) => c[1])).toEqual([1, 3, 5]);
      const cancelled = (bench.scheduler as unknown as { cancellations: Map<string, number> }).cancellations;
      expect([...cancelled.keys()]).toEqual(V.annules.map(([u, c]) => `${u}|${c}`));
    } finally {
      await bench.close();
    }
  }, 60_000);
});

describe("validations sans équivalent dans l'enregistrement", () => {
  it("prompts are capped at 200,000 UTF-16 units (an emoji counts two)", async () => {
    const bench = await setUpBench("sqlite");
    try {
      const post = (body: unknown) =>
        bench.app.inject({
          method: "POST",
          url: "/api/routines",
          headers: { "x-uid": "1", "content-type": "application/json" },
          payload: JSON.stringify(body),
        });
      const atLimit = await post({ name: "A", task_prompt: "\u{1f600}".repeat(100_000) });
      expect([atLimit.statusCode, atLimit.json()]).toEqual([200, { id: 1, ok: true }]);
      const tooLong = await post({ name: "A", system_prompt: "é".repeat(200_001) });
      expect([tooLong.statusCode, tooLong.json()]).toEqual([
        400,
        { detail: "system_prompt trop long (max 200000 caractères)" },
      ]);
    } finally {
      await bench.close();
    }
  });

  it("politiques d'accès illisibles : 503 access_check_failed, pas un refus 403", async () => {
    const bench = await setUpBench("sqlite");
    try {
      await bench.base.exec("DROP TABLE user_groups");
      const r = await bench.app.inject({
        method: "POST",
        url: "/api/routines",
        headers: { "x-uid": "1", "content-type": "application/json" },
        payload: JSON.stringify({ name: "A", connector_id: 1 }),
      });
      expect([r.statusCode, r.json()]).toEqual([
        503,
        {
          detail: {
            code: "engine_unavailable",
            reason: "access_check_failed",
            message: "Contrôle d'accès au serveur indisponible, réessayez.",
          },
        },
      ]);
    } finally {
      await bench.close();
    }
  });

  it("stop of a waiting run promoted meanwhile: stopped as a running run; a failed update keeps it held", async () => {
    const bench = await setUpBench("sqlite");
    try {
      restorePolicy = useRoutinesPolicy({ slots_per_account: 1, wait_max_minutes: 15 });
      const create = async (name: string): Promise<number> =>
        (
          (
            await bench.app.inject({
              method: "POST",
              url: "/api/routines",
              headers: { "x-uid": "1", "content-type": "application/json" },
              payload: JSON.stringify({ name }),
            })
          ).json() as { id: number }
        ).id;
      const stop = (rid: number, runId: number) =>
        bench.app.inject({
          method: "POST",
          url: `/api/routines/${rid}/runs/${runId}/stop`,
          headers: { "x-uid": "1" },
        });
      const [a, c] = [await create("A"), await create("B")];
      const t = Date.now() / 1000;
      const insert = (rid: number, status: string): Promise<number> =>
        bench.base.insertId(
          'INSERT INTO editor_routine_runs(routine_id, owner_user_id, status, "trigger", started_at, heartbeat_at) ' +
            "VALUES (?, 1, ?, 'schedule', ?, ?)",
          [rid, status, t, t],
        );
      const promotedRun = await insert(a, "waiting");
      let release = (): void => undefined;
      const gate = new Promise<void>((ok) => (release = ok));
      const promotion = bench.base.ecriture(async (tx) => {
        await gate;
        await tx.run("UPDATE editor_routine_runs SET status='running' WHERE id=?", [promotedRun]);
      });
      const answer = stop(a, promotedRun);
      setTimeout(release, 200);
      expect((await answer).json()).toEqual({ ok: true, stopping: true });
      await promotion;
      const scheduler = bench.scheduler as unknown as {
        cancellations: Map<string, number>;
        waiting: Map<number, unknown>;
      };
      expect([...scheduler.cancellations.keys()]).toEqual([`1|routine:${a}:run:${promotedRun}`]);
      const routine = await getRoutineInternal(bench.base, c);
      const held = (await bench.scheduler.launchRun(routine as Routine, { trigger: "schedule" })) as number;
      await bench.base.run(
        "CREATE TRIGGER no_cancel BEFORE UPDATE OF status ON editor_routine_runs WHEN NEW.status='cancelled' " +
          "BEGIN SELECT RAISE(ABORT, 'disk full'); END",
      );
      expect((await stop(c, held)).statusCode).toBe(500);
      expect(scheduler.waiting.has(held)).toBe(true);
      await bench.base.run("DROP TRIGGER no_cancel");
      await bench.scheduler.stop();
    } finally {
      await bench.close();
    }
  });

  it("turning a routine off stops its runs (switch: running run flagged; update: waiting run cancelled); turning it on leaves them", async () => {
    const bench = await setUpBench("sqlite");
    try {
      restorePolicy = useRoutinesPolicy({ slots_per_account: 1, wait_max_minutes: 15 });
      const call = async (method: "POST" | "PUT", url: string, body?: unknown): Promise<unknown> =>
        (
          await bench.app.inject({
            method,
            url,
            headers: { "x-uid": "1", ...(body === undefined ? {} : { "content-type": "application/json" }) },
            ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
          })
        ).json();
      const a = ((await call("POST", "/api/routines", { name: "A" })) as { id: number }).id;
      const c = ((await call("POST", "/api/routines", { name: "B" })) as { id: number }).id;
      const t = Date.now() / 1000;
      const running = await bench.base.insertId(
        'INSERT INTO editor_routine_runs(routine_id, owner_user_id, status, "trigger", started_at, heartbeat_at) ' +
          "VALUES (?, 1, 'running', 'schedule', ?, ?)",
        [a, t, t],
      );
      const routine = await getRoutineInternal(bench.base, c);
      const waiting = (await bench.scheduler.launchRun(routine as Routine, {
        trigger: "schedule",
      })) as number;
      const scheduler = bench.scheduler as unknown as {
        cancellations: Map<string, number>;
        waiting: Map<number, unknown>;
      };
      const statuses = async (): Promise<unknown[]> =>
        (await bench.base.all("SELECT status FROM editor_routine_runs ORDER BY id")).map((r) => r["status"]);
      expect(await call("POST", `/api/routines/${a}/enable`)).toEqual({ ok: true, enabled: true });
      expect(await call("PUT", `/api/routines/${c}`, { enabled: true })).toEqual({ ok: true });
      expect([await statuses(), scheduler.cancellations.size]).toEqual([["running", "waiting"], 0]);
      expect(await call("POST", `/api/routines/${a}/disable`)).toEqual({ ok: true, enabled: false });
      expect([...scheduler.cancellations.keys()]).toEqual([`1|routine:${a}:run:${running}`]);
      expect(await call("PUT", `/api/routines/${c}`, { enabled: false })).toEqual({ ok: true });
      expect([await statuses(), scheduler.waiting.has(waiting)]).toEqual([["running", "cancelled"], false]);
    } finally {
      await bench.close();
    }
  });

  it("a routine turned off from another process (the console) has its running run stopped by the watch", async () => {
    const bench = await setUpBench("sqlite");
    try {
      const make = async (name: string): Promise<number> =>
        bench.base.insertId(
          "INSERT INTO editor_routines(owner_user_id, name, cron_expr, task_prompt, enabled, created_at, updated_at) VALUES (1, ?, '', 't', 1, 1, 1)",
          [name],
        );
      const [off, on] = [await make("Off"), await make("On")];
      const t = Date.now() / 1000;
      const runOf = async (rid: number): Promise<number> =>
        bench.base.insertId(
          'INSERT INTO editor_routine_runs(routine_id, owner_user_id, status, "trigger", started_at, heartbeat_at) ' +
            "VALUES (?, 1, 'running', 'schedule', ?, ?)",
          [rid, t, t],
        );
      const [offRun, onRun] = [await runOf(off), await runOf(on)];
      const scheduler = bench.scheduler as unknown as {
        runs: Map<
          number,
          { uid: number; controller: AbortController; registered: boolean; finished: boolean }
        >;
      };
      const entry = () => ({ uid: 1, controller: new AbortController(), registered: true, finished: false });
      scheduler.runs.set(offRun, entry());
      scheduler.runs.set(onRun, entry());
      expect(await bench.scheduler.stopTurnedOff()).toBe(0);
      await bench.base.run("UPDATE editor_routines SET enabled=0 WHERE id=?", [off]);
      expect(await bench.scheduler.stopTurnedOff()).toBe(1);
      expect(scheduler.runs.get(offRun)?.controller.signal.aborted).toBe(true);
      expect(scheduler.runs.get(onRun)?.controller.signal.aborted).toBe(false);
      scheduler.runs.clear();
      await bench.scheduler.stop();
    } finally {
      await bench.close();
    }
  });

  it("historique et filtre : seules les clés présentes, events dédupliqués", () => {
    expect(validateHistory({})).toEqual({});
    expect(validateHistory({ runs_keep: 3, notify_on: null })).toEqual({
      runs_keep: 3,
      notify_on: "all",
    });
    expect(webhookFilter({ events: ["Push", "push", " PUSH "] })).toEqual({
      events: ["push"],
      branch: "",
      repo: "",
    });
  });
});
