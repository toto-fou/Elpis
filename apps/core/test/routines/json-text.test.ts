// SPDX-License-Identifier: MIT
/** apps/core/test/routines/json-text.test.ts — JSON text the routines write (skills and run files columns, the webhook summary the model reads), compared on parsed values. */
import { initialiserBase } from "@elpis/db";
import type { Base } from "@elpis/db";
import { ouvrirBaseDeTest, PG_DE_TEST } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  admitAndInsertRun,
  createRoutine,
  markRunError,
  markRunOk,
  setRoutineWebhook,
  updateRoutine,
} from "../../src/routines/magasin";
import { resumeEvenement } from "../../src/routines/webhooks";

const ENGINES = PG_DE_TEST ? (["sqlite", "postgres"] as const) : (["sqlite"] as const);

describe.each(ENGINES)("stored JSON columns (%s)", (engine) => {
  let t: BaseDeTest;
  let b: Base;
  beforeEach(async () => {
    t = ouvrirBaseDeTest(engine);
    b = t.base;
    await initialiserBase(b);
    await b.run(
      "INSERT INTO users(username, pass_salt, pass_hash, created_at) VALUES ('alice', 's', 'h', 0)",
    );
  });
  afterEach(async () => {
    await t.fermer();
  });

  const column = async (sql: string, id: number): Promise<unknown> => {
    const row = await b.get<{ v: unknown }>(sql, [id]);
    return typeof row?.v === "string" ? JSON.parse(row.v) : row?.v;
  };

  it("skills: non-ASCII names kept, trimmed and deduplicated, on create and update", async () => {
    const rid = await createRoutine(b, 1, {
      name: "r",
      cron_expr: "* * * * *",
      model: null,
      system_prompt: "",
      task_prompt: "x",
      mcp_servers: [],
      skills: ["équipe/déployer", " équipe/déployer ", "日本"],
    });
    const sql = "SELECT skills AS v FROM editor_routines WHERE id=?";
    expect(await column(sql, rid)).toEqual(["équipe/déployer", "日本"]);
    expect((await b.get<{ v: string }>(sql, [rid]))?.v).toBe('["équipe/déployer","日本"]');
    await updateRoutine(b, rid, 1, { skills: ["ü"] });
    expect(await column(sql, rid)).toEqual(["ü"]);
  });

  it("webhook filter: compact JSON text", async () => {
    const rid = await createRoutine(b, 1, {
      name: "r",
      cron_expr: "* * * * *",
      model: null,
      system_prompt: "",
      task_prompt: "x",
      mcp_servers: [],
    });
    await setRoutineWebhook(b, rid, 1, { filter: { events: ["push"], branch: "main", repo: "Org/Été" } });
    const row = await b.get<{ v: string }>("SELECT webhook_filter AS v FROM editor_routines WHERE id=?", [
      rid,
    ]);
    expect(row?.v).toBe('{"events":["push"],"branch":"main","repo":"Org/Été"}');
  });

  it.each(["ok", "error"] as const)("run files written by markRun%s: non-ASCII paths kept", async (kind) => {
    const rid = await createRoutine(b, 1, {
      name: "r",
      cron_expr: "* * * * *",
      model: null,
      system_prompt: "",
      task_prompt: "x",
      mcp_servers: [],
    });
    const run = (await admitAndInsertRun(b, rid, 1, {
      trigger: "manual",
      cap: 10,
      workerBootId: "t",
    })) as number;
    const files = ["rapport-été.md", "rapport-été.md", "日本/a.txt"];
    if (kind === "ok") await markRunOk(b, run, { files });
    else await markRunError(b, run, { error: "e", files });
    expect(await column("SELECT files AS v FROM editor_routine_runs WHERE id=?", run)).toEqual([
      "rapport-été.md",
      "日本/a.txt",
    ]);
  });
});

describe("webhook summary read by the model", () => {
  /** The JSON block of a summary, parsed. */
  const block = (summary: string): unknown => {
    const m = /```json\n([\s\S]*)\n```/.exec(summary);
    return m?.[1] === undefined ? undefined : JSON.parse(m[1]);
  };

  it("a payload without Git fields is quoted whole, non-ASCII as is", () => {
    const payload = { message: "déploiement terminé", rate: 0.5, count: 3, nested: { list: ["日本", null] } };
    const summary = resumeEvenement("custom", payload);
    expect(summary.startsWith("- type: custom\n- payload:\n```json\n")).toBe(true);
    expect(block(summary)).toEqual(payload);
    expect(summary).toContain("déploiement terminé");
    expect(resumeEvenement("custom", { a: "é", n: 1, f: 0.5 })).toBe(
      '- type: custom\n- payload:\n```json\n{\n  "a": "é",\n  "n": 1,\n  "f": 0.5\n}\n```',
    );
  });

  it("a payload is quoted indented, then cut at 1800 characters", () => {
    const summary = resumeEvenement("custom", { list: Array.from({ length: 250 }, (_, i) => i) });
    expect(summary).toContain('```json\n{\n  "list": [\n    0,\n    1,');
    expect(summary.endsWith("\n… (payload truncated)\n```")).toBe(true);
    const cut = resumeEvenement("custom", { text: "é".repeat(3000) });
    expect(cut).toContain("\n… (payload truncated)");
  });
});
