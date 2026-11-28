// SPDX-License-Identifier: MIT
/** apps/core/test/llm/usage-readers.test.ts — the readers of an engine's usage report, timings and prompt progress: the real forms, and arbitrary values (never a throw, never a mutation, counts always safe integers ≥ 0). */
import { describe, expect, it } from "vitest";

import {
  cacheReported,
  readPromptProgress,
  readReportedTimings,
  readReportedUsage,
} from "../../src/llm/usage";

/** Small seeded generator (mulberry32) so a failure replays. */
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const KEYS = [
  "prompt_tokens",
  "completion_tokens",
  "cache_read_input_tokens",
  "cache_creation_input_tokens",
  "prompt_tokens_details",
  "completion_tokens_details",
  "output_tokens_details",
  "reasoning_tokens",
  "thinking_tokens",
  "cached_tokens",
  "prompt_n",
  "prompt_ms",
  "predicted_n",
  "predicted_ms",
  "cache_n",
  "prompt_per_token_ms",
  "predicted_per_token_ms",
  "total",
  "processed",
  "cache",
  "time_ms",
  "__proto__",
  "constructor",
];

function arbitrary(rand: () => number, depth = 0): unknown {
  const pick = Math.floor(rand() * (depth > 2 ? 9 : 12));
  switch (pick) {
    case 0:
      return null;
    case 1:
      return undefined;
    case 2:
      return Math.floor(rand() * 5000);
    case 3:
      return rand() * 100;
    case 4:
      return -Math.floor(rand() * 10);
    case 5:
      return rand() < 0.5 ? "12" : "x";
    case 6:
      return rand() < 0.5;
    case 7:
      return [NaN, Infinity, 2 ** 60][Math.floor(rand() * 3)];
    case 8:
      return [];
    default: {
      const o: Record<string, unknown> = {};
      for (const k of KEYS)
        if (rand() < 0.3)
          Object.defineProperty(o, k, { value: arbitrary(rand, depth + 1), enumerable: true });
      return o;
    }
  }
}

const isCount = (n: number): boolean => Number.isSafeInteger(n) && n >= 0;

describe("readReportedUsage", () => {
  it("reads every engine's real report", () => {
    expect(
      readReportedUsage({ prompt_tokens: 5120, completion_tokens: 310, cache_read_input_tokens: 4096 }),
    ).toMatchObject({
      prompt: 5120,
      completion: 310,
      cacheRead: 4096,
      cacheReported: true,
      reasoning: null,
      promptReported: true,
    });
    expect(
      readReportedUsage({
        prompt_tokens: 2048,
        completion_tokens: 128,
        prompt_tokens_details: { cached_tokens: 1024 },
        completion_tokens_details: { reasoning_tokens: 64 },
      }),
    ).toMatchObject({ cachedTokens: 1024, reasoning: 64, cacheReported: true, cacheRead: 0 });
    expect(
      readReportedUsage({ prompt_tokens: 700, prompt_tokens_details: null, reasoning_tokens: 33 }),
    ).toMatchObject({
      reasoning: 33,
      cacheReported: false,
      completionReported: false,
      completion: 0,
    });
  });

  it("declared reasoning: nested details first, then flat keys; a declared 0 is an answer; a negative skips on", () => {
    const r = (u: unknown): number | null => readReportedUsage(u).reasoning;
    expect(r({ completion_tokens_details: { reasoning_tokens: 0 }, reasoning_tokens: 9 })).toBe(0);
    expect(
      r({
        completion_tokens_details: { reasoning_tokens: -2 },
        output_tokens_details: { thinking_tokens: 6 },
      }),
    ).toBe(6);
    expect(r({ completion_tokens_details: "x", thinking_tokens: 3 })).toBe(3);
    expect(r({ reasoning_tokens: true })).toBeNull();
    expect(r({})).toBeNull();
  });

  it("a count that is not a count is unreadable for prompt and completion, ignored elsewhere", () => {
    expect(readReportedUsage({ prompt_tokens: "x", completion_tokens: 5 })).toMatchObject({
      unreadable: true,
      prompt: 0,
      completion: 5,
    });
    expect(readReportedUsage({ prompt_tokens: 5, cache_read_input_tokens: 1.5 })).toMatchObject({
      unreadable: false,
      cacheRead: 0,
    });
    expect(readReportedUsage("x")).toMatchObject({ prompt: 0, unreadable: false });
    expect(readReportedUsage(null).cacheReported).toBe(false);
  });

  it("10,000 arbitrary values: never throws, never mutates, figures are counts", () => {
    const rand = seeded(7);
    for (let i = 0; i < 10_000; i++) {
      const input = arbitrary(rand);
      const before = JSON.stringify(input);
      const u = readReportedUsage(input);
      expect(JSON.stringify(input)).toBe(before);
      for (const n of [u.prompt, u.completion, u.cacheRead, u.cacheCreation, u.cachedTokens])
        expect(isCount(n)).toBe(true);
      if (u.reasoning !== null) expect(isCount(u.reasoning)).toBe(true);
    }
  });
});

describe("readReportedTimings and readPromptProgress", () => {
  it("reads llama-server's fields; null, text and negative numbers are not reported", () => {
    expect(
      readReportedTimings({ prompt_n: 900, prompt_ms: 300.5, cache_n: 0, predicted_per_token_ms: 20 }),
    ).toEqual({
      promptN: 900,
      promptMs: 300.5,
      cacheN: 0,
      cacheNReported: true,
      predictedPerTokenMs: 20,
      predictedN: undefined,
      predictedMs: undefined,
      promptPerTokenMs: undefined,
    });
    expect(readReportedTimings({ prompt_ms: null, predicted_ms: "10", prompt_n: -1 })).toEqual(
      readReportedTimings({}),
    );
    expect(readReportedTimings([1])).toEqual(readReportedTimings(null));
  });

  it("the cache is reported by the key, the details object or timings.cache_n", () => {
    const none = readReportedTimings({});
    expect(cacheReported(readReportedUsage({ cache_read_input_tokens: 0 }), none)).toBe(true);
    expect(cacheReported(readReportedUsage({ prompt_tokens_details: {} }), none)).toBe(true);
    expect(cacheReported(readReportedUsage({ prompt_tokens: 5 }), readReportedTimings({ cache_n: 0 }))).toBe(
      true,
    );
    expect(cacheReported(readReportedUsage({ prompt_tokens: 5 }), none)).toBe(false);
    expect(cacheReported(readReportedUsage({ cache_read_input_tokens: null }), none)).toBe(true);
    expect(
      cacheReported(readReportedUsage({ prompt_tokens: 5 }), readReportedTimings({ cache_n: null })),
    ).toBe(true);
  });

  it("prompt progress: counts as reported, 0 otherwise", () => {
    expect(readPromptProgress({ total: 8000, cache: 2000, processed: 5000, time_ms: 12.5 })).toEqual({
      total: 8000,
      cache: 2000,
      processed: 5000,
      timeMs: 12.5,
    });
    expect(readPromptProgress("x")).toEqual({ total: 0, cache: 0, processed: 0, timeMs: 0 });
  });

  it("10,000 arbitrary values: never throws, never mutates", () => {
    const rand = seeded(11);
    for (let i = 0; i < 10_000; i++) {
      const input = arbitrary(rand);
      const before = JSON.stringify(input);
      readReportedTimings(input);
      readPromptProgress(input);
      expect(JSON.stringify(input)).toBe(before);
    }
  });
});
