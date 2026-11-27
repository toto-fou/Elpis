// SPDX-License-Identifier: MIT
/** apps/core/test/llm/providers/characterization-openai-usage.test.ts — reading of the usage, timings and prompt progress of OpenAI-compatible streams today: recorded streams with one field altered at a time. */
import "../environnement-fournisseurs";

import {
  ABSENT,
  DELTA,
  LLAMA_USAGE,
  NO_USAGE,
  OPENAI_USAGE,
  OVERFLOW,
  PROGRESS_SKIPPED,
  SAME,
  SGLANG_USAGE,
  USAGE_AT,
  VLLM_USAGE,
  VLLM_USAGE_AT,
  cacheN,
  cachedTokens,
  chain,
  data,
  describeReplays,
  insert,
  llamaChoice,
  measured,
  progressRead,
  promptTokens,
  raw,
  remove,
  rows,
  set,
  splice,
  table,
  tick,
} from "./openai-streams";
import type { Case } from "./openai-streams";

const CASES: Case[] = [];

table(CASES, "usage", "llamacpp", (v) => set(USAGE_AT, ["usage"], v), {
  absent: NO_USAGE,
  null: NO_USAGE,
  "empty text": NO_USAGE,
  text: { result: { usage: "x" } },
  zero: NO_USAGE,
  integer: { result: { usage: 5 } },
  true: { result: { usage: true } },
  false: NO_USAGE,
  "empty array": NO_USAGE,
  array: { result: { usage: [1, "a"] } },
  "empty object": NO_USAGE,
  object: { result: { usage: { a: 1, cache_read_input_tokens: 32 } } },
  "NaN literal": { result: { usage: Number.NaN } },
  "own __proto__ key": { result: { usage: { ["__proto__"]: { a: 1 }, cache_read_input_tokens: 32 } } },
});

table(CASES, "prompt_tokens", "llamacpp", (v) => set(USAGE_AT, ["usage", "prompt_tokens"], v), {
  absent: promptTokens(ABSENT),
  null: promptTokens(null),
  "empty text": promptTokens(""),
  text: promptTokens("x"),
  "digit text": promptTokens("12"),
  zero: promptTokens(0),
  one: promptTokens(1),
  integer: promptTokens(5),
  fraction: promptTokens(1.5),
  negative: promptTokens(-1),
  true: promptTokens(true),
  false: promptTokens(false),
  "empty array": promptTokens([]),
  "empty object": promptTokens({}),
  "NaN literal": promptTokens(Number.NaN),
  "Infinity literal": promptTokens(Infinity),
  "number beyond float range": promptTokens(Infinity),
  "integer beyond 2^53": promptTokens(9007199254740992),
});

table(
  CASES,
  "cached_tokens (OpenAI)",
  "openai",
  (v) => set(6, ["usage", "prompt_tokens_details", "cached_tokens"], v),
  {
    absent: cachedTokens(ABSENT),
    null: cachedTokens(null),
    "empty text": cachedTokens(""),
    text: cachedTokens("x"),
    "digit text": cachedTokens("12", 12),
    zero: cachedTokens(0),
    one: cachedTokens(1, 1),
    integer: cachedTokens(5, 5),
    fraction: cachedTokens(1.5, 1),
    negative: cachedTokens(-1),
    true: cachedTokens(true, 1),
    false: cachedTokens(false),
    "empty array": cachedTokens([]),
    "empty object": cachedTokens({}),
    "NaN literal": cachedTokens(Number.NaN),
    "Infinity literal": { ...cachedTokens(Infinity), error: OVERFLOW },
    "number beyond float range": { ...cachedTokens(Infinity), error: OVERFLOW },
    "integer beyond 2^53": cachedTokens(9007199254740992, 9007199254740992),
  },
);

table(CASES, "timings cache_n", "llamacpp", (v) => set(USAGE_AT, ["timings", "cache_n"], v), {
  absent: cacheN(ABSENT),
  null: cacheN(null),
  "empty text": cacheN(""),
  text: cacheN("x"),
  "digit text": cacheN("12", 12),
  zero: cacheN(0),
  one: cacheN(1, 1),
  integer: cacheN(5, 5),
  fraction: cacheN(1.5, 1),
  negative: cacheN(-1),
  true: cacheN(true, 1),
  false: cacheN(false),
  "empty array": cacheN([]),
  "empty object": cacheN({}),
  "NaN literal": cacheN(Number.NaN),
  "Infinity literal": { ...cacheN(Infinity), error: OVERFLOW },
  "number beyond float range": { ...cacheN(Infinity), error: OVERFLOW },
  "integer beyond 2^53": cacheN(9007199254740992, 9007199254740992),
});

table(
  CASES,
  "prompt_tokens_details (OpenAI)",
  "openai",
  (v) => set(6, ["usage", "prompt_tokens_details"], v),
  {
    absent: {
      result: {
        usage: {
          prompt_tokens: 48,
          completion_tokens: 21,
          total_tokens: 69,
          completion_tokens_details: OPENAI_USAGE.completion_tokens_details,
        },
      },
    },
    null: { result: { usage: { ...OPENAI_USAGE, prompt_tokens_details: null } } },
    text: { result: { usage: { ...OPENAI_USAGE, prompt_tokens_details: "x" } } },
    integer: { result: { usage: { ...OPENAI_USAGE, prompt_tokens_details: 5 } } },
    "empty array": { result: { usage: { ...OPENAI_USAGE, prompt_tokens_details: [] } } },
    "empty object": { result: { usage: { ...OPENAI_USAGE, prompt_tokens_details: {} } } },
  },
);

table(
  CASES,
  "cache_read_input_tokens sent by the server",
  "llamacpp",
  (v) => set(USAGE_AT, ["usage", "cache_read_input_tokens"], v),
  {
    null: { result: { usage: { ...LLAMA_USAGE, cache_read_input_tokens: null } } },
    zero: { result: { usage: { ...LLAMA_USAGE, cache_read_input_tokens: 0 } } },
    integer: { result: { usage: { ...LLAMA_USAGE, cache_read_input_tokens: 5 } } },
    text: { result: { usage: { ...LLAMA_USAGE, cache_read_input_tokens: "x" } } },
    true: { result: { usage: { ...LLAMA_USAGE, cache_read_input_tokens: true } } },
    object: { result: { usage: { ...LLAMA_USAGE, cache_read_input_tokens: { a: 1 } } } },
  },
);

rows(CASES, "usage reports", "llamacpp", [
  [
    "details with cached_tokens 0 hide timings cache_n",
    set(USAGE_AT, ["usage", "prompt_tokens_details"], { cached_tokens: 0 }),
    { result: { usage: { ...LLAMA_USAGE, prompt_tokens_details: { cached_tokens: 0 } } } },
  ],
  [
    "details without cached_tokens fall back to timings cache_n",
    set(USAGE_AT, ["usage", "prompt_tokens_details"], { audio_tokens: 0 }),
    {
      result: {
        usage: { ...LLAMA_USAGE, prompt_tokens_details: { audio_tokens: 0 }, cache_read_input_tokens: 32 },
      },
    },
  ],
  ["a later empty report keeps the earlier", insert(10, data({ choices: [], usage: {} })), SAME],
  ["a later null report keeps the earlier", insert(10, data({ choices: [], usage: null })), SAME],
  [
    "a later report replaces the earlier",
    insert(10, data({ choices: [], usage: { prompt_tokens: 50, completion_tokens: 22 } })),
    { result: { usage: { prompt_tokens: 50, completion_tokens: 22, cache_read_input_tokens: 32 } } },
  ],
  [
    "a later text report replaces the earlier",
    insert(10, data({ choices: [], usage: "x" })),
    { result: { usage: "x" } },
  ],
  ["usage on a content chunk", set(4, ["usage"], { prompt_tokens: 1 }), SAME],
]);

rows(CASES, "usage reports", "openai", [
  [
    "LiteLLM cache keys",
    chain(
      set(6, ["usage", "cache_read_input_tokens"], 30),
      set(6, ["usage", "cache_creation_input_tokens"], 5),
    ),
    { result: { usage: { ...OPENAI_USAGE, cache_read_input_tokens: 30, cache_creation_input_tokens: 5 } } },
  ],
]);

rows(CASES, "usage reports", "sglang", [
  [
    "SGLang details with cached_tokens",
    set(VLLM_USAGE_AT, ["usage", "prompt_tokens_details"], {
      cached_tokens: 16,
      image_tokens: null,
      audio_tokens: null,
      video_tokens: null,
    }),
    {
      result: {
        usage: {
          ...SGLANG_USAGE,
          prompt_tokens_details: {
            cached_tokens: 16,
            image_tokens: null,
            audio_tokens: null,
            video_tokens: null,
          },
          cache_read_input_tokens: 16,
        },
        timings: measured(26, 26, 16),
      },
    },
  ],
  [
    "SGLang usage null on the usage chunk",
    set(VLLM_USAGE_AT, ["usage"], null),
    { result: { usage: {}, timings: {} } },
  ],
]);

rows(CASES, "usage reports", "vllm", [
  [
    "vLLM details with cached_tokens",
    set(VLLM_USAGE_AT, ["usage", "prompt_tokens_details"], { cached_tokens: 16, created_cache_tokens: 0 }),
    {
      result: {
        usage: {
          ...VLLM_USAGE,
          prompt_tokens_details: { cached_tokens: 16, created_cache_tokens: 0 },
          cache_read_input_tokens: 16,
        },
        timings: measured(26, 26, 16),
      },
    },
  ],
]);

table(CASES, "timings", "llamacpp", (v) => set(USAGE_AT, ["timings"], v), {
  absent: SAME,
  null: SAME,
  text: { result: { usage: LLAMA_USAGE, timings: "x" } },
  integer: { result: { usage: LLAMA_USAGE, timings: 5 } },
  "empty array": SAME,
  array: { result: { usage: LLAMA_USAGE, timings: [1, "a"] } },
  "empty object": SAME,
  object: { result: { usage: LLAMA_USAGE, timings: { a: 1 } } },
});

rows(CASES, "timings fields", "llamacpp", [
  [
    "prompt_ms a text",
    set(USAGE_AT, ["timings", "prompt_ms"], "x"),
    { result: { timings: { ...tick(21), prompt_ms: "x" } } },
  ],
  [
    "prompt_per_second null",
    set(USAGE_AT, ["timings", "prompt_per_second"], null),
    { result: { timings: { ...tick(21), prompt_per_second: null } } },
  ],
]);

table(CASES, "prompt_progress", "llamacpp", (v) => set(1, ["prompt_progress"], v), {
  absent: PROGRESS_SKIPPED,
  null: PROGRESS_SKIPPED,
  text: PROGRESS_SKIPPED,
  integer: PROGRESS_SKIPPED,
  "empty array": PROGRESS_SKIPPED,
  array: PROGRESS_SKIPPED,
  "empty object": PROGRESS_SKIPPED,
  object: progressRead({ a: 1 }),
});

rows(CASES, "prompt_progress fields", "llamacpp", [
  [
    "total a digit text",
    set(1, ["prompt_progress", "total"], "48"),
    progressRead({ total: "48", cache: 32, processed: 48, time_ms: 6.25 }),
  ],
  [
    "processed null",
    set(1, ["prompt_progress", "processed"], null),
    progressRead({ total: 48, cache: 32, processed: null, time_ms: 6.25 }),
  ],
  [
    "time_ms NaN",
    set(1, ["prompt_progress", "time_ms"], raw("NaN")),
    progressRead({ total: 48, cache: 32, processed: 48, time_ms: Number.NaN }),
  ],
  ["a content delta in the progress chunk", set(1, DELTA, { content: "perdu" }), SAME],
  ["an id_slot in the progress chunk", set(1, ["id_slot"], 2), SAME],
  [
    "a second progress chunk",
    insert(
      2,
      data({ ...llamaChoice({}), prompt_progress: { total: 48, cache: 32, processed: 40, time_ms: 5 } }),
    ),
    {
      result: { progress: { total: 48, cache: 32, processed: 40, time_ms: 5 } },
      events: splice("llamacpp", 1, 0, ["progress", { total: 48, cache: 32, processed: 40, time_ms: 5 }]),
    },
  ],
]);

table(
  CASES,
  "timings measured by Elpis (vLLM): completion_tokens",
  "vllm",
  (v) => set(VLLM_USAGE_AT, ["usage", "completion_tokens"], v),
  {
    absent: {
      result: {
        usage: { prompt_tokens: 42, total_tokens: 68, completion_tokens_details: { reasoning_tokens: 8 } },
        timings: {},
      },
    },
    null: { result: { usage: { ...VLLM_USAGE, completion_tokens: null }, timings: {} } },
    zero: { result: { usage: { ...VLLM_USAGE, completion_tokens: 0 }, timings: {} } },
    "digit text": { result: { usage: { ...VLLM_USAGE, completion_tokens: "12" }, timings: {} } },
    fraction: { result: { usage: { ...VLLM_USAGE, completion_tokens: 1.5 }, timings: measured(1) } },
    true: { result: { usage: { ...VLLM_USAGE, completion_tokens: true }, timings: {} } },
    "NaN literal": { result: { usage: { ...VLLM_USAGE, completion_tokens: Number.NaN }, timings: {} } },
    "number beyond float range": {
      result: { usage: { ...VLLM_USAGE, completion_tokens: Infinity }, timings: {} },
    },
  },
);

rows(CASES, "timings measured by Elpis (vLLM)", "vllm", [
  [
    "cache reported",
    set(VLLM_USAGE_AT, ["usage", "prompt_tokens_details"], { cached_tokens: 30 }),
    {
      result: {
        usage: { ...VLLM_USAGE, prompt_tokens_details: { cached_tokens: 30 }, cache_read_input_tokens: 30 },
        timings: measured(26, 12, 30),
      },
    },
  ],
  [
    "cache reported larger than the prompt",
    set(VLLM_USAGE_AT, ["usage", "prompt_tokens_details"], { cached_tokens: 100 }),
    {
      result: {
        usage: { ...VLLM_USAGE, prompt_tokens_details: { cached_tokens: 100 }, cache_read_input_tokens: 100 },
        timings: measured(26, 0, 42),
      },
    },
  ],
  [
    "details null",
    set(VLLM_USAGE_AT, ["usage", "prompt_tokens_details"], null),
    { result: { usage: { ...VLLM_USAGE, prompt_tokens_details: null } } },
  ],
  [
    "prompt_tokens a digit text with cache",
    chain(
      set(VLLM_USAGE_AT, ["usage", "prompt_tokens"], "42"),
      set(VLLM_USAGE_AT, ["usage", "prompt_tokens_details"], { cached_tokens: 30 }),
    ),
    {
      result: {
        usage: {
          ...VLLM_USAGE,
          prompt_tokens: "42",
          prompt_tokens_details: { cached_tokens: 30 },
          cache_read_input_tokens: 30,
        },
        timings: measured(26, 0, 0),
      },
    },
  ],
  ["no usage", remove(VLLM_USAGE_AT), { result: { usage: {}, timings: {} } }],
  [
    "engine timings reported",
    set(VLLM_USAGE_AT, ["timings"], { prompt_n: 7, prompt_ms: 70, predicted_n: 3, predicted_ms: 30 }),
    { result: { timings: { prompt_n: 7, prompt_ms: 70, predicted_n: 3, predicted_ms: 30 } } },
  ],
]);

describeReplays("OpenAI-compatible stream chunks today: accounting", CASES);
