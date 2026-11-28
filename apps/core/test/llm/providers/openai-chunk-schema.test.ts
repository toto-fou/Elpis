// SPDX-License-Identifier: MIT
/** apps/core/test/llm/providers/openai-chunk-schema.test.ts — OpenAI-compatible chunk schema and the llama-server control readers: real chunks, reasoning channels, the error rule, usage readings, error events, and a seeded proof over arbitrary values. */
import "../environnement-fournisseurs";

import { afterEach, describe, expect, it } from "vitest";

import { installerCrochetJournal } from "../../../src/journal";
import { consumeLlamaSse } from "../../../src/llm/providers/llamacpp";
import { isAcknowledged, readLiveStreams } from "../../../src/llm/providers/llama-control-schema";
import {
  isShownProgress,
  parseOpenAiChunk,
  readOpenAiUsage,
  readStreamError,
  readTimings,
  reasoningOf,
  reportOf,
} from "../../../src/llm/providers/openai-chunk-schema";
import { ProviderEventError } from "../../../src/llm/reprises";

type Dict = Record<string, unknown>;

const warnings: string[] = [];
installerCrochetJournal((level, message) => {
  if (level === "WARNING") warnings.push(message);
});
afterEach(() => {
  warnings.length = 0;
});

describe("real chunks", () => {
  it("each engine's content, reasoning and tool call chunks read as sent", () => {
    expect(
      parseOpenAiChunk({
        choices: [{ finish_reason: null, index: 0, delta: { reasoning_content: "Je" } }],
        id: "chatcmpl-1",
        id_slot: 2,
        timings: { cache_n: 3 },
      }),
    ).toEqual({
      kind: "chunk",
      chunk: {
        id: "chatcmpl-1",
        id_slot: 2,
        choices: [{ finish_reason: null, delta: { reasoning_content: "Je" } }],
        timings: { cache_n: 3 },
      },
    });
    const sglang = parseOpenAiChunk({
      choices: [
        {
          index: 0,
          delta: {
            role: null,
            content: null,
            reasoning_content: null,
            tool_calls: [{ id: null, index: 0, type: "function", function: { name: null, arguments: "{}" } }],
          },
          logprobs: null,
          finish_reason: null,
          matched_stop: null,
        },
      ],
      usage: null,
    });
    expect(sglang).toEqual({
      kind: "chunk",
      chunk: {
        choices: [
          {
            finish_reason: null,
            delta: {
              role: null,
              content: null,
              reasoning_content: null,
              tool_calls: [{ id: null, index: 0, function: { name: null, arguments: "{}" } }],
            },
          },
        ],
        usage: null,
      },
    });
    const args = { b: 1 };
    const whole = parseOpenAiChunk({
      choices: [{ delta: { tool_calls: [{ id: "c1", function: { name: "a", arguments: args } }] } }],
    });
    expect(
      whole?.kind === "chunk" && whole.chunk.choices?.[0]?.delta?.tool_calls?.[0]?.function?.arguments,
    ).toBe(args);
    expect(parseOpenAiChunk({ choices: [] })).toEqual({ kind: "chunk", chunk: { choices: [] } });
  });

  it("an id_slot that is not an integer reads as absent", () => {
    expect(parseOpenAiChunk({ id_slot: "3", choices: [{ id_slot: 1.5, delta: {} }] })).toEqual({
      kind: "chunk",
      chunk: { choices: [{ delta: {} }] },
    });
  });

  it("reasoning: the first channel holding text; one that is not text is ignored with one warning naming its path", () => {
    expect(reasoningOf({ reasoning_content: "sglang", reasoning: "double" })).toBe("sglang");
    expect(reasoningOf({ reasoning_content: "", reasoning: "vllm" })).toBe("vllm");
    expect(reasoningOf({ reasoning_content: null, content: "x" })).toBe("");
    expect(warnings).toEqual([]);
    expect(reasoningOf({ reasoning_content: { effort: "low" }, reasoning: 3 })).toBe("");
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("[llm] stream reasoning that is not text ignored");
    expect(warnings[0]).toContain("choices.0.delta.reasoning_content is not text");
    expect(warnings[0]).not.toContain("effort");
  });

  it("a prompt progress chunk is read for its head and progress, its choices unread", () => {
    expect(
      parseOpenAiChunk({ id: "c", choices: [5], prompt_progress: { total: 4 }, usage: { prompt_tokens: 1 } }),
    ).toEqual({ kind: "progress", chunk: { id: "c", usage: { prompt_tokens: 1 } }, progress: { total: 4 } });
    expect(() => parseOpenAiChunk({ id: 5, prompt_progress: { total: 4 } })).toThrow("malformed at id");
  });

  it("a value that is not an object is skipped; a malformed field throws ProviderEventError naming its path", () => {
    for (const v of [null, 5, "x", [1], true]) expect(parseOpenAiChunk(v)).toBeNull();
    expect(() => parseOpenAiChunk({ choices: [{ delta: { content: 5 } }] })).toThrow(
      new ProviderEventError("OpenAI-compatible stream chunk is malformed at choices.0.delta.content"),
    );
    expect(() => parseOpenAiChunk({ choices: [{ delta: { tool_calls: [{ index: -1 }] } }] })).toThrow(
      "malformed at choices.0.delta.tool_calls.0.index",
    );
    expect(() => parseOpenAiChunk({ choices: {} })).toThrow("malformed at choices");
  });
});

/** The answer text read from these stream lines. */
async function contentOf(lines: readonly string[]): Promise<string> {
  const r = await consumeLlamaSse(
    {
      async *aiterLines() {
        yield* lines;
      },
      aclose: () => Promise.resolve(),
    },
    {
      tagSplitter: { feed: (t) => [["content", t]], flush: () => [], inThink: false },
      reqId: "r",
      userId: "u",
    },
  );
  return r.content();
}

const CONTENT_LINE = 'data: {"choices": [{"delta": {"content": "ok"}}]}';

describe("stream lines", () => {
  it("[DONE], comments, keep-alives and other SSE fields pass without a warning", async () => {
    const lines = [
      "",
      "   ",
      ": ping",
      ": OPENROUTER PROCESSING",
      "event: message",
      "id: 7",
      "retry: 1000",
      "data:",
      "data: [DONE]",
      "data:[DONE]",
      CONTENT_LINE,
    ];
    expect(await contentOf(lines)).toBe("ok");
    expect(warnings).toEqual([]);
  });

  it("a data line that does not decode is skipped with a warning", async () => {
    expect(await contentOf([CONTENT_LINE, "data: apres done", 'data: {"choices": ['])).toBe("ok");
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("[llm] stream line is not JSON, skipped");
  });
});

describe("error chunks", () => {
  const ERROR = { message: "boom" };
  it.each<[string, Dict, "error" | "chunk"]>([
    ["error without choices", { error: ERROR }, "error"],
    ["error with empty choices", { error: ERROR, choices: [] }, "error"],
    ["error with choices an empty object", { error: ERROR, choices: {} }, "error"],
    ["error text", { error: "x" }, "error"],
    ["error with choices", { error: ERROR, choices: [{ delta: { content: "ok" } }] }, "chunk"],
    ["error an empty object", { error: {} }, "chunk"],
    ["error false", { error: false }, "chunk"],
  ])("%s", (_name, raw, kind) => {
    expect(parseOpenAiChunk(raw)?.kind).toBe(kind);
  });

  it("an error chunk is never refused, whatever else it holds", () => {
    expect(parseOpenAiChunk({ error: ERROR, id: 5, usage: "x" })).toEqual({ kind: "error", error: ERROR });
  });
});

describe("usage, timings and progress", () => {
  it("each engine's report gives the counts and the cache read", () => {
    const llama = readOpenAiUsage(
      { prompt_tokens: 48, completion_tokens: 21, total_tokens: 69 },
      { cache_n: 32 },
    );
    expect(llama).toEqual({
      usage: {
        prompt_tokens: 48,
        completion_tokens: 21,
        total_tokens: 69,
        cache_read_input_tokens: 32,
        cache_creation_input_tokens: 0,
      },
      cacheReported: false,
      cacheDerived: true,
    });
    const vllm = readOpenAiUsage(
      { prompt_tokens: 42, completion_tokens: 26, prompt_tokens_details: { cached_tokens: 16 } },
      {},
    );
    expect(vllm?.usage.cache_read_input_tokens).toBe(16);
    expect(vllm?.cacheReported).toBe(true);
    const litellm = readOpenAiUsage(
      { prompt_tokens: 48, cache_read_input_tokens: 30, cache_creation_input_tokens: 5 },
      { cache_n: 9 },
    );
    expect(litellm?.usage).toMatchObject({ cache_read_input_tokens: 30, cache_creation_input_tokens: 5 });
    expect(litellm?.cacheDerived).toBe(false);
    const zero = readOpenAiUsage(
      { prompt_tokens: 7, prompt_tokens_details: { cached_tokens: 0 } },
      { cache_n: 4 },
    );
    expect(zero?.usage.cache_read_input_tokens).toBe(0);
    expect(
      readOpenAiUsage({ prompt_tokens: 7, prompt_tokens_details: { cached_tokens: "x" } }, {})?.usage,
    ).toEqual({
      prompt_tokens: 7,
      completion_tokens: 0,
      total_tokens: 7,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 0,
    });
    expect(readOpenAiUsage({}, { cache_n: 4 })).toBeUndefined();
    expect(warnings).toEqual([]);
  });

  it("a report, timings or progress that does not parse is ignored with one warning naming the path", () => {
    expect(readOpenAiUsage({ prompt_tokens: "12" }, {})).toBeUndefined();
    expect(readTimings({ prompt_ms: "x" })).toEqual({});
    expect(isShownProgress({ total: 1.5 })).toBe(false);
    expect(reportOf("x", "usage")).toBeUndefined();
    expect(reportOf({}, "usage")).toBeUndefined();
    expect(reportOf(0, "usage")).toBeUndefined();
    expect(warnings).toHaveLength(4);
    expect(warnings[0]).toContain("usage at prompt_tokens does not parse");
    expect(warnings[1]).toContain("timings at prompt_ms does not parse");
    expect(warnings[2]).toContain("prompt_progress at total does not parse");
    expect(warnings[3]).toContain("usage is not an object");
  });
});

describe("error events", () => {
  it.each<[string, unknown, number, string]>([
    ["a status code", { code: 429, message: "lent" }, 429, "lent"],
    ["a status code as digit text", { code: "503" }, 503, "erreur de flux"],
    ["a code in other digits", { code: "٤٠٠" }, 500, "erreur de flux"],
    ["an error type", { type: "rate_limit_exceeded", message: "quota" }, 429, "quota"],
    ["a message that is not text", { message: { a: 1 } }, 500, '{"a":1}'],
    ["a text", "pas du json", 500, "pas du json"],
    ["nothing", null, 500, "erreur de flux"],
  ])("%s", (_name, event, status, text) => {
    const e = readStreamError(event);
    expect([e.status, e.text]).toEqual([status, text]);
  });
});

describe("llama-server control replies", () => {
  it("live streams by conversation id, rows as sent; a row without an id is skipped with a warning", () => {
    const row = { conversation_id: "c1", total_bytes: 10, extra: [1] };
    const live = readLiveStreams([row, { conversation_id: 5 }, "x"]);
    expect([...live.entries()]).toEqual([["c1", row]]);
    expect(live.get("c1")).toBe(row);
    expect(warnings).toHaveLength(1);
    expect(readLiveStreams({}).size).toBe(0);
  });

  it("only success true acknowledges a control call", () => {
    expect([true, false, 1, "true", null].map((success) => isAcknowledged({ success }))).toEqual([
      true,
      false,
      false,
      false,
      false,
    ]);
    expect(isAcknowledged([{ success: true }])).toBe(false);
  });
});

function generator(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const KEYS = [
  "id",
  "id_slot",
  "choices",
  "delta",
  "content",
  "reasoning_content",
  "reasoning",
  "tool_calls",
  "index",
  "function",
  "name",
  "arguments",
  "finish_reason",
  "usage",
  "timings",
  "prompt_progress",
  "error",
  "code",
  "type",
  "message",
  "prompt_tokens",
  "completion_tokens",
  "cache_read_input_tokens",
  "prompt_tokens_details",
  "cached_tokens",
  "cache_n",
  "prompt_ms",
  "total",
  "processed",
  "conversation_id",
  "success",
  "__proto__",
  "constructor",
];
const SCALARS: unknown[] = [
  null,
  true,
  false,
  0,
  1,
  -1,
  1.5,
  2 ** 53 + 1,
  Number.NaN,
  Infinity,
  "",
  "x",
  "12",
  "٤٠٠",
];

function arbitrary(next: () => number, depth: number): unknown {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)] as T;
  const roll = next();
  if (depth <= 0 || roll < 0.35) return pick(SCALARS);
  if (roll < 0.55) return Array.from({ length: Math.floor(next() * 3) }, () => arbitrary(next, depth - 1));
  const entries: [string, unknown][] = [];
  for (let i = Math.floor(next() * 5); i > 0; i--) entries.push([pick(KEYS), arbitrary(next, depth - 1)]);
  return Object.fromEntries(entries);
}

function snapshot(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) =>
    typeof x === "number" && !Number.isFinite(x) ? `number:${x}` : x,
  );
}

const isFields = (v: unknown): v is Dict => typeof v === "object" && v !== null && !Array.isArray(v);
const asFields = (v: unknown): Dict => (isFields(v) ? v : {});

describe("proof over 10,000 arbitrary values", () => {
  it("each reader returns its typed result or the declared failure, and no input is mutated", () => {
    const next = generator(0xc02c0de);
    const kinds = new Set<string>();
    for (let i = 0; i < 10_000; i++) {
      const raw = arbitrary(next, 5);
      const before = snapshot(raw);
      try {
        kinds.add(parseOpenAiChunk(raw)?.kind ?? "skipped");
      } catch (e) {
        expect(e, before).toBeInstanceOf(ProviderEventError);
        kinds.add("refused");
      }
      const reading = readOpenAiUsage(asFields(raw), asFields(raw));
      if (reading !== undefined)
        for (const n of Object.values(reading.usage))
          expect(Number.isSafeInteger(n) && n >= 0, before).toBe(true);
      expect(typeof readTimings(asFields(raw))).toBe("object");
      expect(typeof reasoningOf(asFields(raw))).toBe("string");
      expect(typeof isShownProgress(asFields(raw))).toBe("boolean");
      reportOf(raw, "usage");
      const e = readStreamError(raw);
      expect(Number.isInteger(e.status) && e.status >= 400 && e.status <= 599, before).toBe(true);
      expect(typeof e.text).toBe("string");
      for (const key of readLiveStreams(raw).keys()) expect(typeof key).toBe("string");
      expect(typeof isAcknowledged(raw)).toBe("boolean");
      expect(snapshot(raw), "input mutated").toBe(before);
    }
    expect([...kinds].sort()).toEqual(["chunk", "error", "progress", "refused", "skipped"]);
  });
});
