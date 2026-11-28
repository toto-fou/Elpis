// SPDX-License-Identifier: MIT
/** apps/core/test/loop/usage-forms.test.ts — what the loop decides and shows from the usage report and timings of one engine reply: for every real report form, the "cut by length means the context is full" verdict, the declared reasoning tokens, the cache flags, the usage of a cut request, the run metrics, the thinking budget of the auto-resume. */
import "../moteur-environnement";

import { describe, expect, it } from "vitest";

import { cacheReported, readReportedTimings, readReportedUsage } from "../../src/llm/usage";
import { lengthCutIsCtxFull } from "../../src/loop/dispatch-outils";
import { durationMsFromTimings } from "../../src/loop/journal-llm";
import { calculateMetrics } from "../../src/loop/metriques";
import { ResumeState } from "../../src/loop/reprise";
import { RunContext, RunRecord } from "../../src/loop/run";
import { LiveText } from "../../src/loop/texte-direct";
import { usageRequeteCoupee } from "../../src/loop/usage-requete";

const CTX_SIZES = [0, null, 5700, 8192, 100000];

interface Expected {
  cut: (boolean | null)[];
  reasoning: number | null;
  cacheReported: boolean;
  cut_request: { entree: number; sortie: number; cache: number };
  duration: number | null;
  count: number[];
  metrics: Record<string, unknown>;
  plan: [number, number, boolean, number, number][];
}

/** Report name, usage as the engine sent it (what the stream forwards), timings, expected outcomes of the base. */
const REPORTS: [string, Record<string, unknown> | null, Record<string, unknown> | null, Expected][] = [
  [
    "llama.cpp",
    { prompt_tokens: 5120, completion_tokens: 310, total_tokens: 5430, cache_read_input_tokens: 4096 },
    {
      cache_n: 4096,
      prompt_n: 1024,
      prompt_ms: 512.5,
      prompt_per_token_ms: 0.5,
      predicted_n: 310,
      predicted_ms: 6200.0,
      predicted_per_token_ms: 20.0,
    },
    {
      cut: [null, null, true, false, false],
      reasoning: null,
      cacheReported: true,
      cut_request: { entree: 5120, sortie: 310, cache: 4096 },
      duration: 6712,
      count: [1, 1],
      metrics: {
        duration: 3,
        input_tokens: 5120,
        output_tokens: 310,
        thinking_tokens: 5,
        response_tokens: 305,
        thinking_tokens_estimated: true,
        read_tps: 2000,
        write_tps: 50,
        model: "m",
        thinking: "t",
        finish_reason: "",
        truncated: false,
        truncated_in_think: false,
        cache_read_input_tokens: 4096,
        tool_input_tokens: 40,
      },
      plan: [
        [0, 0, true, 1, 310],
        [0, 1000000, false, 0, 1000000],
        [5700, 0, false, 0, 0],
        [5700, 1000000, false, 0, 1000000],
        [8192, 0, true, 1, 310],
        [8192, 1000000, false, 0, 1000000],
      ],
    },
  ],
  [
    "llama.cpp no cache",
    { prompt_tokens: 900, completion_tokens: 40, total_tokens: 940 },
    { cache_n: 0, prompt_n: 900, prompt_ms: 300.0, predicted_n: 40, predicted_ms: 800.0 },
    {
      cut: [null, null, false, false, false],
      reasoning: null,
      cacheReported: true,
      cut_request: { entree: 900, sortie: 40, cache: 0 },
      duration: 1100,
      count: [1, 0],
      metrics: {
        duration: 3,
        input_tokens: 900,
        output_tokens: 40,
        thinking_tokens: 5,
        response_tokens: 35,
        thinking_tokens_estimated: true,
        read_tps: 3000,
        write_tps: 50,
        model: "m",
        thinking: "t",
        finish_reason: "",
        truncated: false,
        truncated_in_think: false,
        tool_input_tokens: 40,
      },
      plan: [
        [0, 0, true, 1, 40],
        [0, 1000000, false, 0, 1000000],
        [5700, 0, true, 1, 40],
        [5700, 1000000, false, 0, 1000000],
        [8192, 0, true, 1, 40],
        [8192, 1000000, false, 0, 1000000],
      ],
    },
  ],
  [
    "llama.cpp ms only",
    { prompt_tokens: 900, completion_tokens: 40, total_tokens: 940, cache_read_input_tokens: 0 },
    { prompt_n: 900, prompt_ms: 300.0, predicted_n: 40, predicted_ms: 800.0, predicted_per_token_ms: 0 },
    {
      cut: [null, null, false, false, false],
      reasoning: null,
      cacheReported: true,
      cut_request: { entree: 900, sortie: 40, cache: 0 },
      duration: 1100,
      count: [1, 0],
      metrics: {
        duration: 3,
        input_tokens: 900,
        output_tokens: 40,
        thinking_tokens: 5,
        response_tokens: 35,
        thinking_tokens_estimated: true,
        read_tps: 3000,
        write_tps: 50,
        model: "m",
        thinking: "t",
        finish_reason: "",
        truncated: false,
        truncated_in_think: false,
        tool_input_tokens: 40,
      },
      plan: [
        [0, 0, true, 1, 40],
        [0, 1000000, false, 0, 1000000],
        [5700, 0, true, 1, 40],
        [5700, 1000000, false, 0, 1000000],
        [8192, 0, true, 1, 40],
        [8192, 1000000, false, 0, 1000000],
      ],
    },
  ],
  [
    "vllm",
    {
      prompt_tokens: 2048,
      completion_tokens: 128,
      total_tokens: 2176,
      prompt_tokens_details: { cached_tokens: 1024 },
      completion_tokens_details: { reasoning_tokens: 64 },
    },
    {},
    {
      cut: [null, null, false, false, false],
      reasoning: 64,
      cacheReported: true,
      cut_request: { entree: 2048, sortie: 128, cache: 1024 },
      duration: null,
      count: [1, 0],
      metrics: {
        duration: 3,
        input_tokens: 2048,
        output_tokens: 128,
        thinking_tokens: 5,
        response_tokens: 123,
        thinking_tokens_estimated: true,
        read_tps: 0,
        write_tps: 42.7,
        model: "m",
        thinking: "t",
        finish_reason: "",
        truncated: false,
        truncated_in_think: false,
        tool_input_tokens: 40,
      },
      plan: [
        [0, 0, true, 1, 128],
        [0, 1000000, false, 0, 1000000],
        [5700, 0, true, 1, 128],
        [5700, 1000000, false, 0, 1000000],
        [8192, 0, true, 1, 128],
        [8192, 1000000, false, 0, 1000000],
      ],
    },
  ],
  [
    "sglang",
    {
      prompt_tokens: 700,
      completion_tokens: 90,
      total_tokens: 790,
      prompt_tokens_details: null,
      reasoning_tokens: 33,
    },
    {},
    {
      cut: [null, null, false, false, false],
      reasoning: 33,
      cacheReported: false,
      cut_request: { entree: 700, sortie: 90, cache: 0 },
      duration: null,
      count: [0, 0],
      metrics: {
        duration: 3,
        input_tokens: 700,
        output_tokens: 90,
        thinking_tokens: 5,
        response_tokens: 85,
        thinking_tokens_estimated: true,
        read_tps: 0,
        write_tps: 30,
        model: "m",
        thinking: "t",
        finish_reason: "",
        truncated: false,
        truncated_in_think: false,
        tool_input_tokens: 40,
      },
      plan: [
        [0, 0, true, 1, 90],
        [0, 1000000, false, 0, 1000000],
        [5700, 0, true, 1, 90],
        [5700, 1000000, false, 0, 1000000],
        [8192, 0, true, 1, 90],
        [8192, 1000000, false, 0, 1000000],
      ],
    },
  ],
  [
    "openai",
    {
      prompt_tokens: 300,
      completion_tokens: 50,
      total_tokens: 350,
      prompt_tokens_details: { cached_tokens: 0, audio_tokens: 0 },
      completion_tokens_details: { reasoning_tokens: 0, audio_tokens: 0 },
    },
    {},
    {
      cut: [null, null, false, false, false],
      reasoning: 0,
      cacheReported: true,
      cut_request: { entree: 300, sortie: 50, cache: 0 },
      duration: null,
      count: [1, 0],
      metrics: {
        duration: 3,
        input_tokens: 300,
        output_tokens: 50,
        thinking_tokens: 5,
        response_tokens: 45,
        thinking_tokens_estimated: true,
        read_tps: 0,
        write_tps: 16.7,
        model: "m",
        thinking: "t",
        finish_reason: "",
        truncated: false,
        truncated_in_think: false,
        tool_input_tokens: 40,
      },
      plan: [
        [0, 0, true, 1, 50],
        [0, 1000000, false, 0, 1000000],
        [5700, 0, true, 1, 50],
        [5700, 1000000, false, 0, 1000000],
        [8192, 0, true, 1, 50],
        [8192, 1000000, false, 0, 1000000],
      ],
    },
  ],
  [
    "anthropic",
    {
      prompt_tokens: 1500,
      completion_tokens: 200,
      total_tokens: 1700,
      cache_read_input_tokens: 1000,
      cache_creation_input_tokens: 200,
    },
    {},
    {
      cut: [null, null, false, false, false],
      reasoning: null,
      cacheReported: true,
      cut_request: { entree: 1500, sortie: 200, cache: 1000 },
      duration: null,
      count: [1, 1],
      metrics: {
        duration: 3,
        input_tokens: 1500,
        output_tokens: 200,
        thinking_tokens: 5,
        response_tokens: 195,
        thinking_tokens_estimated: true,
        read_tps: 0,
        write_tps: 66.7,
        model: "m",
        thinking: "t",
        finish_reason: "",
        truncated: false,
        truncated_in_think: false,
        cache_read_input_tokens: 1000,
        cache_creation_input_tokens: 200,
        tool_input_tokens: 40,
      },
      plan: [
        [0, 0, true, 1, 200],
        [0, 1000000, false, 0, 1000000],
        [5700, 0, true, 1, 200],
        [5700, 1000000, false, 0, 1000000],
        [8192, 0, true, 1, 200],
        [8192, 1000000, false, 0, 1000000],
      ],
    },
  ],
  [
    "flat thinking_tokens",
    { prompt_tokens: 10, completion_tokens: 20, thinking_tokens: 7 },
    {},
    {
      cut: [null, null, false, false, false],
      reasoning: 7,
      cacheReported: false,
      cut_request: { entree: 10, sortie: 20, cache: 0 },
      duration: null,
      count: [0, 0],
      metrics: {
        duration: 3,
        input_tokens: 10,
        output_tokens: 20,
        thinking_tokens: 5,
        response_tokens: 15,
        thinking_tokens_estimated: true,
        read_tps: 0,
        write_tps: 6.7,
        model: "m",
        thinking: "t",
        finish_reason: "",
        truncated: false,
        truncated_in_think: false,
        tool_input_tokens: 40,
      },
      plan: [
        [0, 0, true, 1, 20],
        [0, 1000000, false, 0, 1000000],
        [5700, 0, true, 1, 20],
        [5700, 1000000, false, 0, 1000000],
        [8192, 0, true, 1, 20],
        [8192, 1000000, false, 0, 1000000],
      ],
    },
  ],
  [
    "output_tokens_details",
    { prompt_tokens: 10, completion_tokens: 20, output_tokens_details: { reasoning_tokens: 5 } },
    {},
    {
      cut: [null, null, false, false, false],
      reasoning: 5,
      cacheReported: false,
      cut_request: { entree: 10, sortie: 20, cache: 0 },
      duration: null,
      count: [0, 0],
      metrics: {
        duration: 3,
        input_tokens: 10,
        output_tokens: 20,
        thinking_tokens: 5,
        response_tokens: 15,
        thinking_tokens_estimated: true,
        read_tps: 0,
        write_tps: 6.7,
        model: "m",
        thinking: "t",
        finish_reason: "",
        truncated: false,
        truncated_in_think: false,
        tool_input_tokens: 40,
      },
      plan: [
        [0, 0, true, 1, 20],
        [0, 1000000, false, 0, 1000000],
        [5700, 0, true, 1, 20],
        [5700, 1000000, false, 0, 1000000],
        [8192, 0, true, 1, 20],
        [8192, 1000000, false, 0, 1000000],
      ],
    },
  ],
  [
    "empty report",
    {},
    {},
    {
      cut: [null, null, null, null, null],
      reasoning: null,
      cacheReported: false,
      cut_request: { entree: 0, sortie: 0, cache: 0 },
      duration: null,
      count: [0, 0],
      metrics: {
        duration: 3,
        input_tokens: 0,
        output_tokens: 0,
        thinking_tokens: 5,
        response_tokens: 0,
        thinking_tokens_estimated: true,
        read_tps: 0,
        write_tps: 0,
        model: "m",
        thinking: "t",
        finish_reason: "",
        truncated: false,
        truncated_in_think: false,
        tool_input_tokens: 40,
      },
      plan: [
        [0, 0, true, 1, 0],
        [0, 1000000, false, 0, 1000000],
        [5700, 0, true, 1, 0],
        [5700, 1000000, false, 0, 1000000],
        [8192, 0, true, 1, 0],
        [8192, 1000000, false, 0, 1000000],
      ],
    },
  ],
  [
    "no report",
    null,
    null,
    {
      cut: [null, null, null, null, null],
      reasoning: null,
      cacheReported: false,
      cut_request: { entree: 0, sortie: 0, cache: 0 },
      duration: null,
      count: [0, 0],
      metrics: {
        duration: 3,
        input_tokens: 0,
        output_tokens: 0,
        thinking_tokens: 5,
        response_tokens: 0,
        thinking_tokens_estimated: true,
        read_tps: 0,
        write_tps: 0,
        model: "m",
        thinking: "t",
        finish_reason: "",
        truncated: false,
        truncated_in_think: false,
        tool_input_tokens: 40,
      },
      plan: [
        [0, 0, true, 1, 0],
        [0, 1000000, false, 0, 1000000],
        [5700, 0, true, 1, 0],
        [5700, 1000000, false, 0, 1000000],
        [8192, 0, true, 1, 0],
        [8192, 1000000, false, 0, 1000000],
      ],
    },
  ],
  [
    "prompt only",
    { prompt_tokens: 100 },
    {},
    {
      cut: [null, null, false, false, false],
      reasoning: null,
      cacheReported: false,
      cut_request: { entree: 100, sortie: 0, cache: 0 },
      duration: null,
      count: [0, 0],
      metrics: {
        duration: 3,
        input_tokens: 100,
        output_tokens: 0,
        thinking_tokens: 5,
        response_tokens: 0,
        thinking_tokens_estimated: true,
        read_tps: 0,
        write_tps: 0,
        model: "m",
        thinking: "t",
        finish_reason: "",
        truncated: false,
        truncated_in_think: false,
        tool_input_tokens: 40,
      },
      plan: [
        [0, 0, true, 1, 0],
        [0, 1000000, false, 0, 1000000],
        [5700, 0, true, 1, 0],
        [5700, 1000000, false, 0, 1000000],
        [8192, 0, true, 1, 0],
        [8192, 1000000, false, 0, 1000000],
      ],
    },
  ],
  [
    "completion only",
    { completion_tokens: 10 },
    {},
    {
      cut: [null, null, null, null, null],
      reasoning: null,
      cacheReported: false,
      cut_request: { entree: 0, sortie: 0, cache: 0 },
      duration: null,
      count: [0, 0],
      metrics: {
        duration: 3,
        input_tokens: 0,
        output_tokens: 10,
        thinking_tokens: 5,
        response_tokens: 5,
        thinking_tokens_estimated: true,
        read_tps: 0,
        write_tps: 3.3,
        model: "m",
        thinking: "t",
        finish_reason: "",
        truncated: false,
        truncated_in_think: false,
        tool_input_tokens: 40,
      },
      plan: [
        [0, 0, true, 1, 10],
        [0, 1000000, false, 0, 1000000],
        [5700, 0, true, 1, 10],
        [5700, 1000000, false, 0, 1000000],
        [8192, 0, true, 1, 10],
        [8192, 1000000, false, 0, 1000000],
      ],
    },
  ],
  [
    "zeros",
    { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
    { prompt_n: 0, predicted_n: 0 },
    {
      cut: [null, null, null, null, null],
      reasoning: null,
      cacheReported: false,
      cut_request: { entree: 0, sortie: 0, cache: 0 },
      duration: null,
      count: [0, 0],
      metrics: {
        duration: 3,
        input_tokens: 0,
        output_tokens: 0,
        thinking_tokens: 5,
        response_tokens: 0,
        thinking_tokens_estimated: true,
        read_tps: 0,
        write_tps: 0,
        model: "m",
        thinking: "t",
        finish_reason: "",
        truncated: false,
        truncated_in_think: false,
        tool_input_tokens: 40,
      },
      plan: [
        [0, 0, true, 1, 0],
        [0, 1000000, false, 0, 1000000],
        [5700, 0, true, 1, 0],
        [5700, 1000000, false, 0, 1000000],
        [8192, 0, true, 1, 0],
        [8192, 1000000, false, 0, 1000000],
      ],
    },
  ],
  [
    "null counts",
    { prompt_tokens: null, completion_tokens: null },
    {},
    {
      cut: [null, null, null, null, null],
      reasoning: null,
      cacheReported: false,
      cut_request: { entree: 0, sortie: 0, cache: 0 },
      duration: null,
      count: [0, 0],
      metrics: {
        duration: 3,
        input_tokens: 0,
        output_tokens: 0,
        thinking_tokens: 5,
        response_tokens: 0,
        thinking_tokens_estimated: true,
        read_tps: 0,
        write_tps: 0,
        model: "m",
        thinking: "t",
        finish_reason: "",
        truncated: false,
        truncated_in_think: false,
        tool_input_tokens: 40,
      },
      plan: [
        [0, 0, true, 1, 0],
        [0, 1000000, false, 0, 1000000],
        [5700, 0, true, 1, 0],
        [5700, 1000000, false, 0, 1000000],
        [8192, 0, true, 1, 0],
        [8192, 1000000, false, 0, 1000000],
      ],
    },
  ],
  [
    "partial timings",
    { prompt_tokens: 50, completion_tokens: 5 },
    { predicted_n: 5, predicted_ms: 100.0 },
    {
      cut: [null, null, false, false, false],
      reasoning: null,
      cacheReported: false,
      cut_request: { entree: 50, sortie: 5, cache: 0 },
      duration: 100,
      count: [0, 0],
      metrics: {
        duration: 3,
        input_tokens: 50,
        output_tokens: 5,
        thinking_tokens: 5,
        response_tokens: 0,
        thinking_tokens_estimated: true,
        read_tps: 0,
        write_tps: 50,
        model: "m",
        thinking: "t",
        finish_reason: "",
        truncated: false,
        truncated_in_think: false,
        tool_input_tokens: 40,
      },
      plan: [
        [0, 0, true, 1, 5],
        [0, 1000000, false, 0, 1000000],
        [5700, 0, true, 1, 5],
        [5700, 1000000, false, 0, 1000000],
        [8192, 0, true, 1, 5],
        [8192, 1000000, false, 0, 1000000],
      ],
    },
  ],
];

function runContext(): RunContext {
  return new RunContext({
    onEvent: null,
    username: "g",
    model: "m",
    chatId: "c1",
    userId: null,
    samplingOverride: null,
    thinkingMode: false,
    isCancelled: null,
    signal: undefined,
    slot: null,
    compressionEnabled: false,
    compactionMaxRounds: null,
    priority: "high",
    liveShell: false,
    startTime: 0,
    modelHasVision: false,
    chatKeySuffix: "",
    runLogTok: "",
    toolsPayload: [],
    toolCfgMap: new Map(),
    builtinHandlers: new Map(),
    toolsPayloadChars: 0,
    maxIter: 10,
    effectiveIterBudget: 10,
    hardIterCap: 20,
  });
}

describe.each(REPORTS)("report: %s", (_name, usage, timings, expected) => {
  it("length cut: window full, output cap, or unknown", () => {
    expect(CTX_SIZES.map((n) => lengthCutIsCtxFull(readReportedUsage(usage), n))).toEqual(expected.cut);
  });

  it("declared reasoning tokens, cache flags, duration", () => {
    expect(readReportedUsage(usage).reasoning).toBe(expected.reasoning);
    expect(cacheReported(readReportedUsage(usage), readReportedTimings(timings))).toBe(
      expected.cacheReported,
    );
    expect(durationMsFromTimings(timings)).toBe(expected.duration);
    const rec = new RunRecord();
    rec.compterRequete(readReportedUsage(usage), readReportedTimings(timings));
    expect([rec.cumulCacheReported, rec.cumulCacheHits]).toEqual(expected.count);
  });

  it("usage of a request cut at the engine", () => {
    expect(usageRequeteCoupee({ usage: usage ?? {}, timings: timings ?? {}, progression: {} })).toEqual(
      expected.cut_request,
    );
  });

  it("run metrics as the final answer builds them", () => {
    const metrics = calculateMetrics(
      {
        usage: {
          prompt_tokens: Number(usage?.["prompt_tokens"] ?? 0),
          completion_tokens: Number(usage?.["completion_tokens"] ?? 0),
          cache_read_input_tokens: Number(usage?.["cache_read_input_tokens"] ?? 0),
          cache_creation_input_tokens: Number(usage?.["cache_creation_input_tokens"] ?? 0),
          tool_input_tokens: 40,
        },
        timings: readReportedTimings(timings),
        model: "m",
        thinking: "t",
        thinking_tokens: 5,
        thinking_tokens_estimated: true,
      },
      3.0,
    );
    expect(metrics).toEqual(expected.metrics);
    expect(Object.keys(metrics)).toEqual(Object.keys(expected.metrics));
  });

  it("thinking budget of the auto-resume (window size x tokens already spent)", async () => {
    const seen: Expected["plan"] = [];
    for (const ctxSize of [0, 5700, 8192])
      for (const spent of [0, 1_000_000]) {
        const resume = new ResumeState();
        resume.thinkTokens = spent;
        const ok = await resume.plan(runContext(), {
          live: new LiveText(null),
          finish: "length",
          toolCalls: [],
          legacyCalls: null,
          iterThinking: "reasoning",
          iterClean: "",
          rawContentExact: "",
          rawResponse: { partial: false, reasoning_channel_native: true },
          usage: readReportedUsage(usage),
          gaugeCtxTotal: ctxSize,
          iteration: 1,
        });
        seen.push([ctxSize, spent, ok, resume.thinkCount, resume.thinkTokens]);
      }
    expect(seen).toEqual(expected.plan);
  });
});

describe("a count sent as null", () => {
  it("is unknown (not 0) where a figure is stored; an absent count is 0", () => {
    const u = readReportedUsage({ prompt_tokens: null, completion_tokens: 3900 });
    expect([u.prompt, u.promptUnknown, u.completion, u.completionUnknown]).toEqual([0, true, 3900, false]);
    const absent = readReportedUsage({ completion_tokens: 5 });
    expect([absent.prompt, absent.promptUnknown]).toEqual([0, false]);
  });
});
