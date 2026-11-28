// SPDX-License-Identifier: MIT
/** apps/core/test/executions/reading-forms.test.ts — executions: what the counters, the engine timings, the sandbox samples, the ownership check and the timeline give for each form they receive. */
import "../moteur-environnement";

import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { upsertChat } from "../../src/chat/stockage";
import { argumentPrincipal, runAccessible, timeline } from "../../src/executions/chronologie";
import { Execution, getRun, upsertRun } from "../../src/executions/registre";

const usage = (o: Record<string, number>): Parameters<Execution["addUsage"]>[0] => ({
  source: "chat",
  status: "ok",
  ...o,
});

describe("counters of a run", () => {
  it.each([
    [12, 12],
    [0, 0],
    [-3, 0],
    [7.9, 7],
  ])("a usage count %s adds %s", (n, expected) => {
    const e = new Execution({ id: "chat-a", kind: "chat" });
    e.addUsage(usage({ input_tokens: n, output_tokens: n }));
    expect([e.input_tokens, e.output_tokens]).toEqual([expected, expected]);
  });

  it("an absent count adds nothing and counts accumulate", () => {
    const e = new Execution({ id: "chat-b", kind: "chat" });
    e.addUsage(usage({ input_tokens: 5 }));
    e.addUsage(usage({ input_tokens: 6, tool_tokens: 4 }));
    expect([e.input_tokens, e.tool_tokens, e.output_tokens]).toEqual([11, 4, 0]);
  });

  it.each([
    [{ prompt_ms: 12.7, predicted_ms: 40 }, [12, 40]],
    [{ prompt_ms: -5, predicted_ms: 0 }, [0, 0]],
    [{ prompt_ms: null }, [0, 0]],
    [{}, [0, 0]],
    [null, [0, 0]],
    [[1], [0, 0]],
    [{ prompt_ms: 3, cache_n: 9, extra: "x" }, [3, 0]],
  ])("engine timings %j count one call and add %j", (timings, ms) => {
    const e = new Execution({ id: "chat-c", kind: "chat" });
    e.addLlmCall(timings);
    expect([e.llm_calls, e.prefill_ms, e.decode_ms]).toEqual([1, ...ms]);
  });

  it("a wait adds its whole milliseconds, a negative one nothing", () => {
    const e = new Execution({ id: "chat-d", kind: "chat" });
    for (const ms of [250, -9, 40.6]) e.addWait(ms);
    expect(e.wait_ms).toBe(290);
  });

  it("sandbox peaks keep the highest sample", () => {
    const e = new Execution({ id: "chat-e", kind: "chat" });
    e.noteSandbox(12.5, 64);
    e.noteSandbox(3, 128);
    expect([e.sandbox_cpu_peak, e.sandbox_mem_peak_mb]).toEqual([12.5, 128]);
  });
});

describe("ownership of a run and its timeline", () => {
  let t: BaseDeTest;
  const base = { kind: "chat", status: "ok", started_at: 100.5, ended_at: 101 };

  beforeAll(async () => {
    t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    for (const nom of ["alice", "bob"])
      await t.base.run(
        "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES(?,?,?,?,?)",
        [nom, "s", "h", 0, 0],
      );
    await upsertRun({ id: "chat-own", user_id: 1, chat_id: "c1", ...base }, t.base);
    await upsertRun({ id: "routine-none", user_id: null, chat_id: "", ...base, kind: "routine" }, t.base);
    await upsertRun({ id: "sub-child", user_id: 1, chat_id: "c1#t", parent_id: "chat-own", ...base }, t.base);
    await t.base.run(
      "INSERT INTO usage_events(ts, user_id, source, run_id, duration_ms, model) VALUES(?,?,?,?,?,?)",
      [105.5, 1, "chat", "chat-own", 2500, "m"],
    );
    await t.base.run(
      "INSERT INTO tool_call_metrics(run_id, user_id, tool_name, ts, duration_ms, call_id, started_at, status) VALUES(?,?,?,?,?,?,?,?)",
      ["chat-own", 1, "shell", 110, 3000, "call-1", null, "success"],
    );
    await upsertChat(
      t.base,
      1,
      "c1",
      "T",
      [
        {
          role: "assistant",
          content: "x",
          run_ids: ["chat-own"],
          tool_history: [
            {
              role: "assistant",
              tool_calls: [{ id: "call-1", function: { name: "shell", arguments: '{"command":"ls"}' } }],
            },
            { role: "tool", tool_call_id: "call-1", content: "ok" },
          ],
        },
      ],
      1.0,
    );
  });
  afterAll(async () => {
    await t.fermer();
  });

  it("only the owner reads a run; an admin reads any run; a run without an owner is for admins", async () => {
    const own = await getRun(t.base, "chat-own");
    const none = await getRun(t.base, "routine-none");
    expect([runAccessible(own, 1), runAccessible(own, 2), runAccessible(own, 2, true)]).toEqual([
      true,
      false,
      true,
    ]);
    expect([runAccessible(none, 1), runAccessible(none, 0), runAccessible(none, 1, true)]).toEqual([
      false,
      false,
      true,
    ]);
    expect(runAccessible(null, 1, true)).toBe(false);
  });

  it("the timeline orders the turns, the tool calls (with their argument and result) and the children", async () => {
    const run = await getRun(t.base, "chat-own");
    const tl = await timeline(t.base, run as NonNullable<typeof run>);
    const events = tl["events"] as Record<string, unknown>[];
    expect(events.map((e) => [e["type"], Number(e["at"])])).toEqual(
      [
        ["llm", 103],
        ["child", 100.5],
        ["tool", 107],
      ].sort((a, b) => (a[1] as number) - (b[1] as number)),
    );
    const tool = events.find((e) => e["type"] === "tool");
    expect([tool?.["argument"], tool?.["result"]]).toEqual(["command: ls", "ok"]);
    expect((tl["children"] as unknown[]).length).toBe(1);
  });

  it.each([
    ['{"command":"ls -la"}', "command: ls -la"],
    ['{"zzz": 1}', '{"zzz": 1}'],
    ['{"path": ""}', '{"path": ""}'],
    ["{broken", "{broken"],
    ["plain text", "plain text"],
  ])("argument %j shows as %j", (raw, shown) => {
    expect(argumentPrincipal(raw)).toBe(shown);
  });
});
