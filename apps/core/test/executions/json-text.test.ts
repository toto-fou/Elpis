// SPDX-License-Identifier: MIT
/** apps/core/test/executions/json-text.test.ts — the `tool_families` column of a run as written and as read back (stored forms of the old core included), and the run row and timeline numbers served, compared on values. */
import "../moteur-environnement";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest, PG_DE_TEST } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { exporter, timeline } from "../../src/executions/chronologie";
import { Execution, getRun, upsertRun } from "../../src/executions/registre";

const ENGINES = PG_DE_TEST ? (["sqlite", "postgres"] as const) : (["sqlite"] as const);
/** A served value with its numbers as plain JS numbers, however the server wrapped them. */
const numbers = (o: unknown): unknown => JSON.parse(JSON.stringify(o)) as unknown;

describe("tool families written by a run", () => {
  it("one JSON object of counts, keys sorted, non-ASCII family names kept", () => {
    const e = new Execution({ id: "chat-j", kind: "chat" });
    for (const name of ["shell", "é", "fs", "shell"]) e.addToolCall(name, "success");
    const text = e.row()["tool_families"];
    expect(typeof text).toBe("string");
    const parsed = JSON.parse(text as string) as Record<string, number>;
    expect([Object.keys(parsed), parsed]).toEqual([["fs", "shell", "é"], { fs: 1, shell: 2, é: 1 }]);
    expect(text).toBe('{"fs":1,"shell":2,"é":1}');
  });
});

describe.each(ENGINES)("run row read back (%s)", (engine) => {
  let t: BaseDeTest;
  beforeEach(async () => {
    t = ouvrirBaseDeTest(engine);
    await initialiserBase(t.base);
    await t.base.run(
      "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES('a','s','h',0,0)",
    );
  });
  afterEach(async () => {
    await t.fermer();
  });

  const families = async (stored: string): Promise<unknown> => {
    await t.base.run("DELETE FROM runs");
    await upsertRun(
      {
        id: "chat-r",
        user_id: 1,
        chat_id: "c1",
        kind: "chat",
        status: "ok",
        started_at: 100,
        ended_at: 101.5,
        tool_families: stored,
      },
      t.base,
    );
    return numbers((await getRun(t.base, "chat-r"))?.["tool_families"]);
  };

  // stored tool_families -> value served
  const FORMS: [string, string, unknown][] = [
    ["empty", "", {}],
    ["not JSON", "{oops", {}],
    ["counts", '{"fs": 2, "shell": 1}', { fs: 2, shell: 1 }],
    ["whole-number float of the old core", '{"fs": 2.0}', { fs: 2 }],
    ["bare NaN of the old core", '{"fs": NaN, "shell": 1}', { fs: null, shell: 1 }],
    ["non-ASCII name", '{"\\u00e9": 1, "日本": 3}', { é: 1, 日本: 3 }],
  ];
  it.each(FORMS)("%s", async (_name, stored, served) => {
    expect(await families(stored)).toEqual(served);
  });

  it("instants of the row, the timeline and the export keep their value", async () => {
    await upsertRun(
      { id: "chat-t", user_id: 1, chat_id: "", kind: "chat", status: "ok", started_at: 100, ended_at: 101.5 },
      t.base,
    );
    await t.base.run(
      "INSERT INTO usage_events(ts, user_id, source, run_id, duration_ms, model) VALUES(?,?,?,?,?,?)",
      [105, 1, "chat", "chat-t", 2000, "modèle-été"],
    );
    const run = (await getRun(t.base, "chat-t")) ?? {};
    expect([Number(run["started_at"]), Number(run["ended_at"])]).toEqual([100, 101.5]);
    const tl = numbers(await timeline(t.base, run)) as { events: Record<string, unknown>[] };
    expect(tl.events.map((e) => [e["type"], e["at"], e["ts"], e["model"]])).toEqual([
      ["llm", 103, 105, "modèle-été"],
    ]);
    const exported = numbers(await exporter(t.base, run)) as Record<string, unknown>;
    expect([exported["format"], (exported["events"] as unknown[]).length]).toEqual(["elpis-run/1", 1]);
  });
});
