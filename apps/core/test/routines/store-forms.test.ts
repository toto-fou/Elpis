// SPDX-License-Identifier: MIT
/** apps/core/test/routines/store-forms.test.ts — what the routine store reads from a stored row and writes as usage figures, per form, plus who sees and changes which routine. */
import { randomBytes } from "node:crypto";

import { FlottantPy } from "@elpis/common";
import { initialiserBase } from "@elpis/db";
import type { Base } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { configurerCoffre } from "@elpis/security";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import * as R from "../../src/routines/magasin";

configurerCoffre({
  cleEnv: randomBytes(32).toString("base64"),
  systeme: "/nonexistent/vault.key",
  repli: "/nonexistent/.vault.key",
});

const BIG = 2n ** 60n;
const THROWS = Symbol("throws");

/** A complete real row of `editor_routines` as the database returns it. */
const ROW: Record<string, unknown> = {
  id: 1,
  owner_user_id: 2,
  name: "n",
  cron_expr: "0 9 * * *",
  model: null,
  system_prompt: "",
  task_prompt: "t",
  mcp_snapshot: "[]",
  skills: "[]",
  thinking_mode: 0,
  enabled: 1,
  created_at: 1700000000.5,
  updated_at: 1700000000.5,
  last_fire_minute: null,
  runs_keep: 0,
  notify_on: "all",
  notify_keep: 0,
  webhook_enabled: 0,
  webhook_secret_enc: null,
  webhook_filter: "{}",
  trigger_after_id: null,
  trigger_after_on: "ok",
  agents_enabled: 0,
  connector_id: null,
};

const plain = (v: unknown): unknown => (v instanceof FlottantPy ? v.valeur : v);

/** `form → outcome` of one column, read through `rowToRoutine` on an otherwise real row. */
function readColumn(column: string, field: string, form: unknown): unknown {
  try {
    return plain(R.rowToRoutine({ ...ROW, [column]: form })[field]);
  } catch {
    return THROWS;
  }
}

const FLAG_FORMS: [unknown, boolean][] = [
  [0, false],
  [1, true],
  [2, true],
  [-1, true],
  [null, false],
  ["", false],
  ["0", true],
  ["1", true],
  ["x", true],
  [true, true],
  [false, false],
  [1.5, true],
  [BIG, true],
];

describe("routine row: flags", () => {
  it.each(["thinking_mode", "enabled", "webhook_enabled"])("%s", (column) => {
    expect(FLAG_FORMS.map(([form]) => readColumn(column, column, form))).toEqual(FLAG_FORMS.map(([, o]) => o));
  });
  it("has-secret flag", () => {
    const forms: [unknown, boolean][] = [
      ["x", true],
      ["", false],
      [null, false],
      [5, true],
      [true, true],
    ];
    expect(forms.map(([f]) => readColumn("webhook_secret_enc", "webhook_has_secret", f))).toEqual(
      forms.map(([, o]) => o),
    );
  });
});

describe("routine row: identifiers and links", () => {
  it("connector_id", () => {
    const forms: [unknown, unknown][] = [
      [null, null],
      [0, null],
      [5, 5],
      ["7", 7],
      ["x", THROWS],
      ["", null],
      [1.5, 1],
      [true, 1],
      [-3, -3],
      [BIG, Number(BIG)],
      [0.5, 0],
    ];
    expect(forms.map(([f]) => readColumn("connector_id", "connector_id", f))).toEqual(forms.map(([, o]) => o));
  });
  it("trigger_after_id", () => {
    const forms: [unknown, unknown][] = [
      [null, null],
      [0, null],
      [3, 3],
      ["7", 7],
      ["x", null],
      ["", null],
      [1.5, 1],
      [true, 1],
      [BIG, Number(BIG)],
    ];
    expect(forms.map(([f]) => readColumn("trigger_after_id", "trigger_after_id", f))).toEqual(
      forms.map(([, o]) => o),
    );
  });
  it("trigger_after_on", () => {
    const forms: [unknown, unknown][] = [
      ["ok", "ok"],
      ["error", "error"],
      ["always", "always"],
      ["maybe", "maybe"],
      ["", "ok"],
      [null, "ok"],
      [5, 5],
      [" OK ", " OK "],
    ];
    expect(forms.map(([f]) => readColumn("trigger_after_on", "trigger_after_on", f))).toEqual(
      forms.map(([, o]) => o),
    );
  });
  it("id and owner_user_id are passed through as stored", () => {
    for (const column of ["id", "owner_user_id"])
      expect([1, "1", null, 1.5, BIG].map((f) => readColumn(column, column, f))).toEqual([1, "1", null, 1.5, BIG]);
  });
});

describe("routine row: text, JSON and counters", () => {
  it("mcp_snapshot", () => {
    const forms: [unknown, unknown][] = [
      ["[]", []],
      ["null", null],
      ["{", []],
      ['{"a":1}', { a: 1 }],
      ['[1,"a",{"id":"x"}]', [1, "a", { id: "x" }]],
      ['"s"', "s"],
      ["5", 5],
      ["", []],
      [null, []],
      [5, []],
    ];
    expect(forms.map(([f]) => readColumn("mcp_snapshot", "mcp_snapshot", f))).toEqual(forms.map(([, o]) => o));
  });
  it("skills", () => {
    const forms: [unknown, unknown][] = [
      ["[]", []],
      ["null", []],
      ["{", []],
      ['["a"," b ",3]', ["a", "b"]],
      ['{"a":1}', []],
      ["", []],
      [null, []],
    ];
    expect(forms.map(([f]) => readColumn("skills", "skills", f))).toEqual(forms.map(([, o]) => o));
  });
  it("webhook_filter", () => {
    const forms: [unknown, unknown][] = [
      ["{}", {}],
      ["null", {}],
      ["[1]", {}],
      ["x", {}],
      ["", {}],
      [null, {}],
      ['{"events":["push"],"branch":5}', { events: ["push"], branch: 5 }],
    ];
    expect(forms.map(([f]) => readColumn("webhook_filter", "webhook_filter", f))).toEqual(
      forms.map(([, o]) => o),
    );
  });
  it("counters and notification policy", () => {
    const keep: [unknown, unknown][] = [
      [0, 0],
      [3, 3],
      [600, 500],
      [-1, 0],
      [2.5, 2],
      [null, 0],
      ["5", 5],
      ["x", 0],
      [true, 0],
      [BIG, 500],
      [1e30, 500],
    ];
    expect(keep.map(([f]) => readColumn("runs_keep", "runs_keep", f))).toEqual(keep.map(([, o]) => o));
    const on: [unknown, unknown][] = [
      ["all", "all"],
      ["ERROR ", "error"],
      ["none", "none"],
      ["x", "all"],
      [5, "all"],
      [null, "all"],
      ["", "all"],
    ];
    expect(on.map(([f]) => readColumn("notify_on", "notify_on", f))).toEqual(on.map(([, o]) => o));
  });
  it("plain text columns are returned as stored", () => {
    expect(["n", null, 5].map((f) => readColumn("name", "name", f))).toEqual(["n", null, 5]);
    expect(["m", "", null, 5].map((f) => readColumn("model", "model", f))).toEqual(["m", "", null, 5]);
    expect([null, "2026-01-01T00:00", 5].map((f) => readColumn("last_fire_minute", "last_fire_minute", f))).toEqual([
      null,
      "2026-01-01T00:00",
      5,
    ]);
  });
});

describe("store over a real database", () => {
  let t: BaseDeTest;
  let b: Base;
  const champs = (name = "r"): R.ChampsRoutine => ({
    name,
    cron_expr: "* * * * *",
    model: null,
    system_prompt: "",
    task_prompt: "x",
    mcp_servers: [],
  });

  beforeEach(async () => {
    t = ouvrirBaseDeTest("sqlite");
    b = t.base;
    await initialiserBase(b);
    for (const nom of ["alice", "bob"])
      await b.run("INSERT INTO users(username, pass_salt, pass_hash, created_at) VALUES (?, 's', 'h', 0)", [nom]);
  });
  afterEach(async () => {
    await t.fermer();
  });

  /** `[ok, input_tokens, output_tokens, duration_ms]` of a run closed with this usage, or THROWS. */
  async function closed(kind: "ok" | "error", bilan: Record<string, number>): Promise<unknown> {
    const rid = await R.createRoutine(b, 1, champs());
    const id = await R.admitAndInsertRun(b, rid, 1, { trigger: "manual", cap: 100, workerBootId: "t" });
    try {
      const ok =
        kind === "ok"
          ? await R.markRunOk(b, id as number, bilan)
          : await R.markRunError(b, id as number, { error: "e", ...bilan });
      const r = await R.getRun(b, id as number, 1);
      return [ok, r?.["input_tokens"], r?.["output_tokens"], r?.["duration_ms"], r?.["status"]];
    } catch {
      return THROWS;
    }
  }

  it.each(["ok", "error"] as const)("usage figures written by markRun%s", async (kind) => {
    const forms: [Record<string, number>, unknown][] = [
      [{}, [true, 0, 0, 0, kind]],
      [{ inputTokens: NaN }, THROWS],
      [{ inputTokens: -5, outputTokens: -1 }, [true, -5, -1, 0, kind]],
      [{ inputTokens: 7.9, outputTokens: 2.5 }, [true, 7, 2, 0, kind]],
      [{ inputTokens: Infinity }, THROWS],
      [{ inputTokens: 1e30 }, [true, 1e30, 0, 0, kind]],
      [{ durationMs: NaN }, THROWS],
      [{ durationMs: -50 }, [true, 0, 0, -50, kind]],
    ];
    const got: unknown[] = [];
    for (const [bilan] of forms) got.push(await closed(kind, bilan));
    expect(got).toEqual(forms.map(([, o]) => o));
  });

  it("who sees, changes and deletes a routine: the owner only, except the by-id reads reserved to the executor", async () => {
    const rid = await R.createRoutine(b, 1, champs());
    await R.setRoutineWebhook(b, rid, 1, { enabled: true, secret: "s3cret" });
    const run = await R.admitAndInsertRun(b, rid, 1, { trigger: "manual", cap: 10, workerBootId: "t" });
    const verdicts = {
      getOwner: (await R.getRoutine(b, rid, 1)) !== null,
      getOther: (await R.getRoutine(b, rid, 2)) !== null,
      internal: (await R.getRoutineInternal(b, rid)) !== null,
      listOwner: (await R.listRoutines(b, 1)).length,
      listOther: (await R.listRoutines(b, 2)).length,
      runOwner: (await R.getRun(b, run as number, 1)) !== null,
      runOther: (await R.getRun(b, run as number, 2)) !== null,
      runsOwner: (await R.listRuns(b, rid, 1)).length,
      runsOther: (await R.listRuns(b, rid, 2)).length,
      updateOther: await R.updateRoutine(b, rid, 2, { name: "x" }),
      webhookOther: await R.setRoutineWebhook(b, rid, 2, { enabled: false }),
      enableOther: await R.setRoutineEnabled(b, rid, 2, false),
      deleteOther: await R.deleteRoutine(b, rid, 2),
      secretById: await R.getRoutineWebhookSecret(b, rid),
      secretUnknown: await R.getRoutineWebhookSecret(b, 9999),
      enabledList: (await R.listEnabledRoutines(b)).map((r) => r["id"]),
      stillThere: (await R.getRoutine(b, rid, 1))?.["name"],
      webhookEnabled: (await R.getRoutine(b, rid, 1))?.["webhook_enabled"],
    };
    expect(verdicts).toEqual({
      getOwner: true,
      getOther: false,
      internal: true,
      listOwner: 1,
      listOther: 0,
      runOwner: true,
      runOther: false,
      runsOwner: 1,
      runsOther: 0,
      updateOther: false,
      webhookOther: false,
      enableOther: false,
      deleteOther: false,
      secretById: "s3cret",
      secretUnknown: null,
      enabledList: [rid],
      stillThere: "r",
      webhookEnabled: true,
    });
  });

  it("a flag stored as text or as 2 is read as true; a bad connector_id fails every read, the lists included", async () => {
    const a = await R.createRoutine(b, 1, champs("a"));
    await b.run("UPDATE editor_routines SET enabled=2 WHERE id=?", [a]);
    await b.run("UPDATE editor_routines SET thinking_mode='x' WHERE id=?", [a]);
    const r = await R.getRoutine(b, a, 1);
    expect([r?.["enabled"], r?.["thinking_mode"]]).toEqual([true, true]);
    expect((await R.listEnabledRoutines(b)).length).toBe(0);
    const c = await R.createRoutine(b, 1, champs("c"));
    await b.run("UPDATE editor_routines SET connector_id='x' WHERE id=?", [c]);
    await expect(R.getRoutine(b, c, 1)).rejects.toThrow();
    await expect(R.getRoutineInternal(b, c)).rejects.toThrow();
    await expect(R.listRoutines(b, 1)).rejects.toThrow();
    await expect(R.listEnabledRoutines(b)).rejects.toThrow();
  });

  it("a run row: instants and files as served", async () => {
    const rid = await R.createRoutine(b, 1, champs());
    const id = await R.admitAndInsertRun(b, rid, 1, { trigger: "manual", cap: 10, workerBootId: "t" });
    await R.markRunOk(b, id as number, { summary: "s", files: ["/a"] });
    const run = await R.getRun(b, id as number, 1);
    expect(Object.keys(run ?? {})).toEqual([
      "id",
      "routine_id",
      "owner_user_id",
      "status",
      "trigger",
      "started_at",
      "ended_at",
      "duration_ms",
      "input_tokens",
      "output_tokens",
      "summary",
      "error",
      "tool_limit_reached",
      "worker_boot_id",
      "heartbeat_at",
      "files",
    ]);
    expect([run?.["started_at"] instanceof FlottantPy || typeof run?.["started_at"] === "number", run?.["files"]]).toEqual([
      true,
      '["/a"]',
    ]);
  });
});
