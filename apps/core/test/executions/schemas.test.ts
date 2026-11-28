// SPDX-License-Identifier: MIT
/** apps/core/test/executions/schemas.test.ts — the timings, run, row and history schemas of the executions code: each form gives its reading, an item that does not read is skipped and traced, and a proof over 10,000 seeded values. */
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { brancherJournal } from "@elpis/common";

import { runAccessible, timeline } from "../../src/executions/chronologie";
import { Execution, getRun, upsertRun } from "../../src/executions/registre";
import {
  historyEntrySchema,
  readItems,
  readToolCalls,
  runViewSchema,
  timingsSchema,
  toolTimesSchema,
  usageTimesSchema,
} from "../../src/executions/run-schema";

const warn = vi.fn();
brancherJournal(() => ({ debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() }));
beforeEach(() => warn.mockClear());

describe("engine timings", () => {
  it.each([
    [{ prompt_ms: 1.5, predicted_ms: 2 }, true],
    [{ prompt_ms: null, predicted_ms: undefined }, true],
    [{}, true],
    [{ prompt_ms: "1" }, false],
    [{ predicted_ms: true }, false],
    [{ prompt_ms: Number.NaN }, false],
    [{ prompt_ms: Infinity }, false],
    [[1], false],
    [null, false],
  ])("%j reads: %s", (raw, ok) => {
    expect(timingsSchema.safeParse(raw).success).toBe(ok);
  });

  it("a report that does not read counts the call, adds no duration and warns once without the value", () => {
    const e = new Execution({ id: "chat-t", kind: "chat" });
    e.addLlmCall({ prompt_ms: "secret-text" });
    e.addLlmCall({ prompt_ms: "secret-text" });
    expect([e.llm_calls, e.prefill_ms, e.decode_ms]).toEqual([2, 0, 0]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain("prompt_ms");
    expect(String(warn.mock.calls[0]?.[0])).not.toContain("secret-text");
  });

  it("a count that is not finite adds nothing", () => {
    const e = new Execution({ id: "chat-n", kind: "chat" });
    e.addUsage({ source: "chat", status: "ok", input_tokens: Number.NaN, output_tokens: Infinity });
    e.addWait(Number.NaN);
    expect([e.input_tokens, e.output_tokens, e.wait_ms]).toEqual([0, 0, 0]);
  });
});

describe("run row and ownership", () => {
  const row = {
    id: "chat-1",
    user_id: 7,
    chat_id: "c",
    kind: "chat",
    status: "ok",
    started_at: { valeur: 5 },
    ended_at: null,
  };

  it("reads a served row (whole REAL values wrapped) and a database row (plain numbers)", () => {
    expect(runViewSchema.parse(row)).toMatchObject({ started_at: 5, ended_at: null, user_id: 7 });
    expect(runViewSchema.parse({ ...row, started_at: 5.5, user_id: 7n }).user_id).toBe(7);
  });

  it.each([
    ["owner", { ...row }, 7, false, true],
    ["other account", { ...row }, 8, false, false],
    ["text owner", { ...row, user_id: "7" }, 7, false, false],
    ["no owner", { ...row, user_id: null }, 7, false, false],
    ["unreadable row", { id: 5 }, 7, false, false],
    ["admin on an unreadable row of a run that exists", { id: 5 }, 7, true, true],
  ])("%s: access %s", (_n, run, uid, admin, expected) => {
    expect(runAccessible(run, uid, admin)).toBe(expected);
  });

  it("reads the times of a usage row and of a tool row, a bigint duration included", () => {
    expect(usageTimesSchema.parse({ ts: 1.5, duration_ms: 12n, model: "x" })).toEqual({
      ts: 1.5,
      duration_ms: 12,
    });
    expect(
      toolTimesSchema.parse({ call_id: null, started_at: null, ts: 1, duration_ms: 0 }).call_id,
    ).toBeNull();
    expect(usageTimesSchema.safeParse({ ts: "1", duration_ms: 1 }).success).toBe(false);
  });
});

describe("tool history", () => {
  it("keeps the entries and calls that read, skips the others with one trace naming the field", () => {
    const entries = readItems(
      historyEntrySchema,
      [{ role: "tool", tool_call_id: "a", content: "x" }, { role: 5 }, "text", { role: "assistant" }],
      "[test] history",
    );
    expect(entries.map((e) => e.role)).toEqual(["tool", "assistant"]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain("[test] history");
    const calls = readToolCalls([
      { id: "c1", function: { name: "n", arguments: "{}" } },
      { id: 7 },
      { function: null },
    ]);
    expect(calls.map((c) => c.id)).toEqual(["c1", undefined]);
  });
});

describe("timeline rows that do not read", () => {
  it("an unreadable usage row and an unreadable tool row are skipped, the other events are listed", async () => {
    const t = ouvrirBaseDeTest("sqlite");
    try {
      await initialiserBase(t.base);
      await upsertRun(
        {
          id: "chat-x",
          kind: "chat",
          status: "ok",
          user_id: null,
          chat_id: "",
          started_at: 1.5,
          ended_at: 2.5,
        },
        t.base,
      );
      const usage = "INSERT INTO usage_events(ts, source, run_id, duration_ms, model) VALUES(?,?,?,?,?)";
      await t.base.run(usage, [10.5, "chat", "chat-x", 500, "m"]);
      await t.base.run(usage, ["not-a-number", "chat", "chat-x", 500, "m"]);
      const tool =
        "INSERT INTO tool_call_metrics(run_id, user_id, tool_name, ts, duration_ms, call_id, status) VALUES(?,?,?,?,?,?,?)";
      await t.base.run(tool, ["chat-x", 1, "shell", 20.5, 100, "c1", "success"]);
      await t.base.run(tool, ["chat-x", 1, "shell", 21.5, "slow", "c2", "success"]);
      const run = await getRun(t.base, "chat-x");
      const events = (await timeline(t.base, run as NonNullable<typeof run>))["events"] as { type: string }[];
      expect(events.map((e) => e.type)).toEqual(["llm", "tool"]);
      expect(
        warn.mock.calls.map((c) => String(c[0])).filter((l) => /usage row|tool call row/u.test(l)),
      ).toHaveLength(2);
    } finally {
      await t.fermer();
    }
  });
});

/** mulberry32: a small seeded generator, so a failing case can be replayed. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const KEYS = [
  "__proto__",
  "constructor",
  "id",
  "user_id",
  "ts",
  "duration_ms",
  "prompt_ms",
  "role",
  "tool_calls",
  "content",
];
const SCALARS: unknown[] = [null, true, 0, 1, -1.5, "", "abc", 7n, 2 ** 53, NaN, Infinity, { valeur: 2 }];
function junk(r: () => number, depth: number): unknown {
  const k = r();
  if (depth > 4 || k < 0.45) return SCALARS[Math.floor(r() * SCALARS.length)];
  if (k < 0.7) return Array.from({ length: Math.floor(r() * 4) }, () => junk(r, depth + 1));
  const o: Record<string, unknown> = {};
  for (let i = Math.floor(r() * 6); i > 0; i--)
    Object.defineProperty(o, KEYS[Math.floor(r() * KEYS.length)] ?? "x", {
      value: junk(r, depth + 1),
      enumerable: true,
      configurable: true,
      writable: true,
    });
  return o;
}

describe("proof over 10,000 seeded values", () => {
  it.each([
    ["timingsSchema", timingsSchema],
    ["runViewSchema", runViewSchema],
    ["usageTimesSchema", usageTimesSchema],
    ["toolTimesSchema", toolTimesSchema],
    ["historyEntrySchema", historyEntrySchema],
  ] as const)("%s never throws and never changes its input", (_n, schema) => {
    const r = seeded(20261128);
    for (let i = 0; i < 10_000; i++) {
      const value = junk(r, 0);
      const before = structuredClone(value);
      schema.safeParse(value);
      expect(value).toEqual(before);
    }
  });
});
