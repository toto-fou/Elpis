// SPDX-License-Identifier: MIT
/** apps/core/test/observability/figures-characterization.test.ts — how the usage and metrics code reads a figure (a count, an amount, a label) and what a scrape prints for real rows: form → outcome tables and one Prometheus text. */
import { createUser } from "@elpis/auth";
// eslint-disable-next-line elpis/no-python-shim -- the decoder's float wrapper is an input form of the reader under test
import { FlottantPy } from "@elpis/common";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { logMetric } from "../../src/observability/metriques-evenements";
import { textePrometheus } from "../../src/observability/prometheus";
import { fmtTokens } from "../../src/observability/providers/usage";
import { normalizeUsage } from "../../src/observability/usage-contexte";
import { usageDuCompte } from "../../src/observability/usage-compte";
import {
  entierPositif,
  recordUsage,
  tokenBreakdown,
  usageGroup,
  usageTotals,
} from "../../src/observability/usage-registre";

const THROWS = "THROWS";

function outcome(f: () => unknown): unknown {
  try {
    return f();
  } catch (e) {
    return `${THROWS} ${e instanceof Error ? e.name : "?"}`;
  }
}

/** Forms of one figure and what each reader gives: [count (entierPositif, tokenBreakdown input, normalizeUsage prompt and reasoning), fmtTokens]. */
const FORMS: readonly (readonly [string, unknown, unknown, string])[] = [
  ["undefined", undefined, 0, "0"],
  ["null", null, 0, "0"],
  ["0", 0, 0, "0"],
  ["12", 12, 12, "12"],
  ["12.9", 12.9, 12, "12"],
  ["-5", -5, 0, "0"],
  ["-0.5", -0.5, 0, "0"],
  ["NaN", Number.NaN, 0, "0"],
  ["bigint 7", 7n, 7, "7"],
  ["bigint above 2^53", 2n ** 53n + 2n, 9007199254740994, "9007199255 M"],
  ["false", false, 0, "0"],
  ['"12"', "12", 12, "12"],
  ['" 40 "', " 40 ", 40, "40"],
  ['"+7"', "+7", 7, "7"],
  ['"1.5"', "1.5", 0, "0"],
  ['""', "", 0, "0"],
  ['"abc"', "abc", 0, "0"],
  ["FlottantPy(5)", new FlottantPy(5), 5, "5"],
  ["FlottantPy(NaN)", new FlottantPy(Number.NaN), 0, "0"],
  ["[]", [], 0, "0"],
  ["{}", {}, 0, "0"],
  ["[3]", [3], 0, "0"],
  ["1e21", 1e21, 1e21, "1000000000000000 M"],
];

/** Forms that Python's int() read and nothing real writes: read as absent (count 0). */
const RETIRED_FORMS: readonly (readonly [string, unknown])[] = [
  ["true", true],
  ['"1_0"', "1_0"],
  ["Arabic-Indic digits", "\u0661\u0662"],
];

/** Non-finite numbers: not figures, absent. */
const NON_FINITE: readonly (readonly [string, number])[] = [
  ["Infinity", Number.POSITIVE_INFINITY],
  ["-Infinity", Number.NEGATIVE_INFINITY],
];

/** Forms the usage report reader counts as 0: it takes only safe integers (an engine sends no fraction, text, bigint or float wrapper). */
const NOT_A_REPORT_COUNT = new Set([
  "12.9",
  "bigint 7",
  "bigint above 2^53",
  '"12"',
  '" 40 "',
  '"+7"',
  "FlottantPy(5)",
  "1e21",
]);

describe("a count read from a stored row or a usage report", () => {
  it.each(FORMS)("%s", (name, value, count, formatted) => {
    const reported = NOT_A_REPORT_COUNT.has(name) ? 0 : count;
    expect(outcome(() => entierPositif(value))).toBe(count);
    expect(outcome(() => tokenBreakdown(value, 0).input)).toBe(count);
    expect(outcome(() => normalizeUsage({ prompt_tokens: value }).input_tokens)).toBe(reported);
    expect(
      outcome(
        () => normalizeUsage({ completion_tokens_details: { reasoning_tokens: value } }).thinking_tokens,
      ),
    ).toBe(reported);
    expect(fmtTokens(value)).toBe(formatted);
  });

  it.each([...RETIRED_FORMS, ...NON_FINITE])("%s is absent", (_name, value) => {
    expect(entierPositif(value)).toBe(0);
    expect(fmtTokens(value)).toBe("0");
  });

  it("a usage report is read key by key: the OpenAI and the Anthropic spellings, the first non-zero one wins", () => {
    expect(
      normalizeUsage({ prompt_tokens: 0, input_tokens: 9, completion_tokens: 0, output_tokens: 3 }),
    ).toEqual({
      input_tokens: 9,
      output_tokens: 3,
      cache_read_tokens: 0,
      cache_creation_tokens: 0,
      tool_tokens: 0,
      thinking_tokens: 0,
    });
    for (const odd of [null, [], "x", {}, { completion_tokens_details: "text" }])
      expect(normalizeUsage(odd)).toEqual({
        input_tokens: 0,
        output_tokens: 0,
        cache_read_tokens: 0,
        cache_creation_tokens: 0,
        tool_tokens: 0,
        thinking_tokens: 0,
      });
  });
});

const NOW = 1_800_000_000;

describe("totals, groups and the scrape text for rows the real writers produce", () => {
  let t: BaseDeTest;
  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW * 1000);
    t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    await createUser(t.base, "alice", "pw-alice", { isAdmin: 0 });
    await createUser(t.base, "bob", "pw-bob", { isAdmin: 1 });
    const turns: readonly [number, number, string, string, number, number, number, number, string][] = [
      [60, 1, "chat", "model/a", 1000, 200, 800, 50, "ok"],
      [120, 1, "routine", "model/a", 400, 40, 0, 0, "ok"],
      [180, 2, "chat", 'mod"x\\\nel', 90, 10, 30, 5, "error"],
      [240, 2, "chat", "", 70, 5, 0, 0, "ok"],
    ];
    for (const [age, userId, source, model, input, output, cache, thinking, status] of turns)
      await recordUsage(t.base, {
        ts: NOW - age,
        userId,
        source,
        model,
        inputTokens: input,
        outputTokens: output,
        cacheReadTokens: cache,
        thinkingTokens: thinking,
        status,
        durationMs: 100,
        iterations: 2,
      });
    await logMetric(t.base, "message_sent", 1, { role: "assistant", user: "alice" });
    await logMetric(t.base, "write_tps", 12.345, {});
    await logMetric(t.base, "llm_latency", 0.5, {});
  });
  afterAll(async () => {
    vi.useRealTimers();
    await t.fermer();
  });

  it("usageTotals and usageGroup", async () => {
    expect(await usageTotals(t.base, NOW - 3600)).toEqual({
      turns: 4,
      input_tokens: 1560,
      output_tokens: 255,
      thinking_tokens: 55,
      cache_read_tokens: 830,
      cache_creation_tokens: 0,
      tool_tokens: 0,
      duration_ms: 400,
      iterations: 8,
      failures: 1,
      users: 2,
      total_tokens: 1815,
      response_tokens: 200,
      input_new_tokens: 730,
    });
    const rows = await usageGroup(t.base, "user_id", NOW - 3600);
    expect(rows.map((r) => [r["key"], r["value"], r["turns"], r["failures"]])).toEqual([
      [1, 1640, 2, 0],
      [2, 175, 2, 1],
    ]);
  });

  it("the account's own usage", async () => {
    const u = await usageDuCompte(t.base, 1, 7);
    expect(u["tokens"]).toMatchObject({ input: 1400, output: 240, cache: 800, thinking: 50, response: 190 });
    expect(u["messages"]).toEqual({ sent: 0, received: 1 });
    expect(u["chats"]).toEqual({ active: 0, archived: 0, total: 0 });
  });

  it("the Prometheus text", async () => {
    const texte = await textePrometheus({
      base: t.base,
      systeme: {
        virtualMemory: () => ({ total: 8, available: 4, percent: 50, used: 4 }) as never,
        diskUsage: () => ({ total: 10, used: 2, free: 8, percent: 20 }) as never,
      },
      cpuPourcent: () => 12.5,
      echantillons: [["rss", () => 1024]],
      pid: 7,
      santeLlm: async () => ({ server_reachable: true, kv_cache: { used: 3, total: 10, pct: 30 } }),
    });
    expect(texte).toMatchInlineSnapshot(`
      "# HELP elpis_up Application is running
      # TYPE elpis_up gauge
      elpis_up 1
      # HELP elpis_users_total Total registered users
      # TYPE elpis_users_total gauge
      elpis_users_total 2
      # HELP elpis_chats_active Total active chats
      # TYPE elpis_chats_active gauge
      elpis_chats_active 0
      # HELP elpis_messages_total Total assistant messages
      # TYPE elpis_messages_total gauge
      elpis_messages_total 1
      # HELP elpis_avg_tps Average tokens per second (1h)
      # TYPE elpis_avg_tps gauge
      elpis_avg_tps 12.35
      # HELP elpis_avg_latency_seconds Average LLM latency in seconds (1h)
      # TYPE elpis_avg_latency_seconds gauge
      elpis_avg_latency_seconds 0.5
      # HELP elpis_rag_hits_24h RAG queries in last 24 hours
      # TYPE elpis_rag_hits_24h gauge
      elpis_rag_hits_24h 0
      # HELP elpis_tool_calls_24h Tool calls in last 24 hours
      # TYPE elpis_tool_calls_24h gauge
      elpis_tool_calls_24h 0
      # HELP elpis_tokens_total Tokens consumed over the window
      # TYPE elpis_tokens_total gauge
      # HELP elpis_turns_total LLM turns over the window
      # TYPE elpis_turns_total gauge
      # HELP elpis_tokens_by_model Tokens per model over the window
      # TYPE elpis_tokens_by_model gauge
      # HELP elpis_tokens_by_source Tokens per source over the window
      # TYPE elpis_tokens_by_source gauge
      # HELP elpis_turns_by_source LLM turns per source over the window
      # TYPE elpis_turns_by_source gauge
      # HELP elpis_turns_by_status LLM turns per outcome over the window
      # TYPE elpis_turns_by_status gauge
      # HELP elpis_tokens_offhours Tokens produced outside business hours
      # TYPE elpis_tokens_offhours gauge
      elpis_tokens_total{window="1d"} 1815
      elpis_turns_total{window="1d"} 4
      elpis_tokens_offhours{window="1d"} 0
      elpis_tokens_by_model{window="1d",model="unknown"} 75
      elpis_tokens_by_model{window="1d",model="modx el"} 100
      elpis_tokens_by_model{window="1d",model="model/a"} 1640
      elpis_tokens_by_source{window="1d",source="chat"} 1375
      elpis_turns_by_source{window="1d",source="chat"} 3
      elpis_tokens_by_source{window="1d",source="routine"} 440
      elpis_turns_by_source{window="1d",source="routine"} 1
      elpis_turns_by_status{window="1d",status="error"} 1
      elpis_turns_by_status{window="1d",status="ok"} 3
      elpis_tokens_total{window="7d"} 1815
      elpis_turns_total{window="7d"} 4
      elpis_tokens_offhours{window="7d"} 0
      elpis_tokens_by_model{window="7d",model="unknown"} 75
      elpis_tokens_by_model{window="7d",model="modx el"} 100
      elpis_tokens_by_model{window="7d",model="model/a"} 1640
      elpis_tokens_by_source{window="7d",source="chat"} 1375
      elpis_turns_by_source{window="7d",source="chat"} 3
      elpis_tokens_by_source{window="7d",source="routine"} 440
      elpis_turns_by_source{window="7d",source="routine"} 1
      elpis_turns_by_status{window="7d",status="error"} 1
      elpis_turns_by_status{window="7d",status="ok"} 3
      elpis_tokens_total{window="30d"} 1815
      elpis_turns_total{window="30d"} 4
      elpis_tokens_offhours{window="30d"} 0
      elpis_tokens_by_model{window="30d",model="unknown"} 75
      elpis_tokens_by_model{window="30d",model="modx el"} 100
      elpis_tokens_by_model{window="30d",model="model/a"} 1640
      elpis_tokens_by_source{window="30d",source="chat"} 1375
      elpis_turns_by_source{window="30d",source="chat"} 3
      elpis_tokens_by_source{window="30d",source="routine"} 440
      elpis_turns_by_source{window="30d",source="routine"} 1
      elpis_turns_by_status{window="30d",status="error"} 1
      elpis_turns_by_status{window="30d",status="ok"} 3
      # HELP elpis_routine_runs Routine runs per status over the window
      # TYPE elpis_routine_runs gauge
      # HELP elpis_scheduler_last_seen_seconds Age of the last scheduler heartbeat (-1 = never)
      # TYPE elpis_scheduler_last_seen_seconds gauge
      elpis_scheduler_last_seen_seconds -1
      # HELP elpis_maintenance_last_run_seconds Age of the last upkeep pass (-1 = never)
      # TYPE elpis_maintenance_last_run_seconds gauge
      elpis_maintenance_last_run_seconds -1
      # HELP elpis_scheduler_skipped_minutes_24h Cron minutes never evaluated in last 24h
      # TYPE elpis_scheduler_skipped_minutes_24h gauge
      elpis_scheduler_skipped_minutes_24h 0
      # HELP elpis_cpu_percent CPU usage percent
      # TYPE elpis_cpu_percent gauge
      elpis_cpu_percent 12.5
      # HELP elpis_memory_used_bytes Memory used in bytes
      # TYPE elpis_memory_used_bytes gauge
      elpis_memory_used_bytes 4
      # HELP elpis_memory_total_bytes Total memory in bytes
      # TYPE elpis_memory_total_bytes gauge
      elpis_memory_total_bytes 8
      # HELP elpis_disk_used_bytes Disk used in bytes
      # TYPE elpis_disk_used_bytes gauge
      elpis_disk_used_bytes 2
      # HELP elpis_disk_total_bytes Disk total in bytes
      # TYPE elpis_disk_total_bytes gauge
      elpis_disk_total_bytes 10
      # HELP elpis_proc Per-process resource & app counters (live)
      # TYPE elpis_proc gauge
      elpis_proc{metric="rss",pid="7"} 1024.0
      # HELP elpis_llm_server_up LLM server reachable
      # TYPE elpis_llm_server_up gauge
      elpis_llm_server_up 1
      # HELP elpis_kv_cache_used KV cache slots used
      # TYPE elpis_kv_cache_used gauge
      elpis_kv_cache_used 3
      # HELP elpis_kv_cache_total KV cache slots total
      # TYPE elpis_kv_cache_total gauge
      elpis_kv_cache_total 10
      "
    `);
  });
});
