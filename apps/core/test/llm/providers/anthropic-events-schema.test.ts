// SPDX-License-Identifier: MIT
/** apps/core/test/llm/providers/anthropic-events-schema.test.ts — Anthropic stream event schema: documented events, unknown types, malformed fields, usage reports, and a seeded proof over arbitrary values. */
import "../environnement-fournisseurs";

import { afterEach, describe, expect, it } from "vitest";

import { installerCrochetJournal } from "../../../src/journal";
import { parseAnthropicEvent, readAnthropicUsage } from "../../../src/llm/providers/anthropic-events-schema";
import { KIND_UNKNOWN, llmErrorKind, ProviderEventError } from "../../../src/llm/reprises";

/** The `data:` lines of the streaming documentation, decoded. */
const DOCUMENTED: [string, string, unknown][] = [
  [
    "message_start",
    '{"type": "message_start", "message": {"id": "msg_1", "type": "message", "role": "assistant", "content": [], "model": "claude-opus-5-5", "stop_reason": null, "stop_sequence": null, "usage": {"input_tokens": 25, "output_tokens": 1}}}',
    {
      type: "message_start",
      message: { model: "claude-opus-5-5", usage: { input_tokens: 25, output_tokens: 1 } },
    },
  ],
  [
    "text block start",
    '{"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}}',
    { type: "content_block_start", index: 0, content_block: { type: "other", name: "text" } },
  ],
  [
    "tool_use block start",
    '{"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_01","name":"get_weather","input":{}}}',
    {
      type: "content_block_start",
      index: 1,
      content_block: { type: "tool_use", id: "toolu_01", name: "get_weather" },
    },
  ],
  [
    "thinking block start",
    '{"type": "content_block_start", "index": 0, "content_block": {"type": "thinking", "thinking": "", "signature": ""}}',
    {
      type: "content_block_start",
      index: 0,
      content_block: { type: "thinking", thinking: "", signature: "" },
    },
  ],
  [
    "text delta",
    '{"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "Hello"}}',
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Hello" } },
  ],
  [
    "input json delta",
    '{"type": "content_block_delta","index": 1,"delta": {"type": "input_json_delta","partial_json": "{\\"location\\": \\"San Fra"}}',
    {
      type: "content_block_delta",
      index: 1,
      delta: { type: "input_json_delta", partial_json: '{"location": "San Fra' },
    },
  ],
  [
    "thinking delta",
    '{"type": "content_block_delta", "index": 0, "delta": {"type": "thinking_delta", "thinking": "I need"}}',
    { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "I need" } },
  ],
  [
    "signature delta",
    '{"type": "content_block_delta", "index": 0, "delta": {"type": "signature_delta", "signature": "EqQB"}}',
    { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "EqQB" } },
  ],
  ["block stop", '{"type": "content_block_stop", "index": 0}', { type: "content_block_stop", index: 0 }],
  [
    "message delta",
    '{"type": "message_delta", "delta": {"stop_reason": "end_turn", "stop_sequence":null}, "usage": {"output_tokens": 15}}',
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 15 } },
  ],
  ["message stop", '{"type": "message_stop"}', { type: "message_stop" }],
  ["ping", '{"type": "ping"}', { type: "ping" }],
  [
    "error",
    '{"type": "error", "error": {"type": "overloaded_error", "message": "Overloaded"}}',
    { type: "error", error: { type: "overloaded_error", message: "Overloaded" } },
  ],
];

describe("parseAnthropicEvent", () => {
  it.each(DOCUMENTED)("%s as documented", (_name, line, expected) => {
    expect(parseAnthropicEvent(JSON.parse(line))).toEqual(expected);
  });

  it("types this reader does not use become other, at every level", () => {
    expect(parseAnthropicEvent({ type: "content_block_flush" })).toEqual({
      type: "other",
      name: "content_block_flush",
    });
    expect(parseAnthropicEvent({ index: 0 })).toEqual({ type: "other", name: "" });
    expect(
      parseAnthropicEvent({
        type: "content_block_delta",
        index: 0,
        delta: { type: "citations_delta", citation: {} },
      }),
    ).toEqual({ type: "content_block_delta", index: 0, delta: { type: "other", name: "citations_delta" } });
    expect(
      parseAnthropicEvent({
        type: "content_block_start",
        index: 2,
        content_block: { type: "server_tool_use" },
      }),
    ).toEqual({
      type: "content_block_start",
      index: 2,
      content_block: { type: "other", name: "server_tool_use" },
    });
  });

  it("a malformed known event names its type and the path, never the value", () => {
    const cases: [unknown, string][] = [
      [
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: 987654 } },
        "Anthropic stream event content_block_delta is malformed at delta.text",
      ],
      [
        { type: "content_block_stop", index: -3 },
        "Anthropic stream event content_block_stop is malformed at index",
      ],
      [
        { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: 987654 } },
        "Anthropic stream event content_block_start is malformed at content_block.id",
      ],
      [
        { type: "message_delta", delta: { stop_reason: 987654 } },
        "Anthropic stream event message_delta is malformed at delta.stop_reason",
      ],
      [987654, "Anthropic stream event is not a JSON object"],
      [[1], "Anthropic stream event is not a JSON object"],
    ];
    for (const [raw, message] of cases) {
      let thrown: unknown;
      try {
        parseAnthropicEvent(raw);
      } catch (e) {
        thrown = e;
      }
      expect(thrown).toBeInstanceOf(ProviderEventError);
      expect((thrown as Error).message).toBe(message);
      expect((thrown as Error).message).not.toContain("987654");
    }
  });

  it("an absent index is block 0; a present one must be a safe integer >= 0", () => {
    expect(parseAnthropicEvent({ type: "content_block_stop" })).toEqual({
      type: "content_block_stop",
      index: 0,
    });
    expect(parseAnthropicEvent({ type: "content_block_delta", delta: null })).toEqual({
      type: "content_block_delta",
      index: 0,
      delta: null,
    });
    for (const index of [null, -1, 1.5, "0", 2 ** 53])
      expect(() => parseAnthropicEvent({ type: "content_block_stop", index })).toThrow(
        "Anthropic stream event content_block_stop is malformed at index",
      );
  });

  it("a redacted thinking block is the decoded object itself", () => {
    const block = JSON.parse('{"type": "redacted_thinking", "data": "xx", "extra": {"k": 1}}') as unknown;
    const event = parseAnthropicEvent({ type: "content_block_start", index: 1, content_block: block });
    expect(event.type === "content_block_start" && event.content_block).toBe(block);
  });

  it("an error event is never refused: whatever its error holds, a status name and a text", () => {
    const detail = (error: unknown): unknown => {
      const event = parseAnthropicEvent(error === undefined ? { type: "error" } : { type: "error", error });
      return event.type === "error" ? event.error : null;
    };
    expect(detail({ type: "api_error", message: "m" })).toEqual({ type: "api_error", message: "m" });
    expect(detail({ type: "api_error" })).toEqual({ type: "api_error", message: '{"type":"api_error"}' });
    expect(detail("texte brut")).toEqual({ type: "", message: "texte brut" });
    expect(detail({ type: 5, message: 6 })).toEqual({ type: "", message: '{"type":5,"message":6}' });
    expect(detail(undefined)).toEqual({ type: "", message: "{}" });
    expect(detail(null)).toEqual({ type: "", message: "{}" });
  });

  it("is classified as an unexpected failure, like the Python errors it replaces", () => {
    expect(llmErrorKind(new ProviderEventError("x"))).toBe(KIND_UNKNOWN);
  });
});

describe("readAnthropicUsage", () => {
  const lines: string[] = [];
  afterEach(() => {
    installerCrochetJournal(null);
    lines.length = 0;
  });

  it("a report as documented, with nullable counts and keys it does not read", () => {
    expect(
      readAnthropicUsage(
        { input_tokens: 12, cache_read_input_tokens: null, output_tokens: 1, service_tier: "standard" },
        "message_start",
      ),
    ).toEqual({ input_tokens: 12, cache_read_input_tokens: null, output_tokens: 1 });
  });

  it("no report: undefined, without a warning", () => {
    installerCrochetJournal((_level, message) => void lines.push(message));
    expect(readAnthropicUsage(undefined, "message_start")).toBeUndefined();
    expect(readAnthropicUsage(null, "message_start")).toBeUndefined();
    expect(lines).toEqual([]);
  });

  it("a report that does not parse is ignored with a warning naming the event and the path, never the value", () => {
    installerCrochetJournal((_level, message) => void lines.push(message));
    expect(readAnthropicUsage({ input_tokens: "987654" }, "message_delta")).toBeUndefined();
    expect(lines.filter((l) => l.includes("usage ignored"))).toEqual([
      expect.stringContaining("message_delta usage ignored"),
    ]);
    expect(lines.join("\n")).toContain("at input_tokens");
    expect(lines.join("\n")).not.toContain("987654");
    for (const bad of [
      5,
      "ab",
      [],
      { output_tokens: -1 },
      { output_tokens: 1.5 },
      { output_tokens: Number.NaN },
    ])
      expect(readAnthropicUsage(bad, "message_start")).toBeUndefined();
  });
});

/** Seeded generator (mulberry32) over the forms a decoded stream line can take. */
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
  "type",
  "index",
  "delta",
  "content_block",
  "message",
  "usage",
  "text",
  "thinking",
  "signature",
  "partial_json",
  "id",
  "name",
  "model",
  "stop_reason",
  "error",
  "input_tokens",
  "output_tokens",
  "cache_read_input_tokens",
  "__proto__",
  "constructor",
];
const TYPES = [
  "message_start",
  "content_block_start",
  "content_block_delta",
  "content_block_stop",
  "message_delta",
  "message_stop",
  "ping",
  "error",
  "text_delta",
  "thinking_delta",
  "signature_delta",
  "input_json_delta",
  "tool_use",
  "thinking",
  "redacted_thinking",
  "toString",
  "future",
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
  " 12 ",
];

function arbitrary(next: () => number, depth: number): unknown {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)] as T;
  const roll = next();
  if (depth <= 0 || roll < 0.35) return pick(SCALARS);
  if (roll < 0.5) return pick(TYPES);
  if (roll < 0.6) return Array.from({ length: Math.floor(next() * 3) }, () => arbitrary(next, depth - 1));
  const entries: [string, unknown][] = [];
  if (next() < 0.8) entries.push(["type", pick(TYPES)]);
  if (String(entries[0]?.[1]).startsWith("content_block") && next() < 0.7)
    entries.push(["index", pick([0, 1, 2, -1, 1.5, "0", null])]);
  for (let i = Math.floor(next() * 4); i > 0; i--) entries.push([pick(KEYS), arbitrary(next, depth - 1)]);
  return Object.fromEntries(entries);
}

function snapshot(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) =>
    typeof x === "number" && !Number.isFinite(x) ? `number:${x}` : x,
  );
}

describe("proof over 10,000 arbitrary values", () => {
  it("parse returns an event or throws ProviderEventError, usage never throws, and no input is mutated", () => {
    const next = generator(0x5eed44);
    const kinds = new Set<string>();
    for (let i = 0; i < 10_000; i++) {
      const raw = arbitrary(next, 4);
      const before = snapshot(raw);
      try {
        kinds.add(parseAnthropicEvent(raw).type);
      } catch (e) {
        expect(e, before).toBeInstanceOf(ProviderEventError);
        kinds.add("refused");
      }
      const usage = readAnthropicUsage(raw, "message_delta");
      if (usage !== undefined)
        for (const n of Object.values(usage))
          expect(n === null || Number.isSafeInteger(n), before).toBe(true);
      expect(snapshot(raw), "input mutated").toBe(before);
    }
    expect([...kinds].sort()).toEqual([
      "content_block_delta",
      "content_block_start",
      "content_block_stop",
      "error",
      "message_delta",
      "message_start",
      "message_stop",
      "other",
      "ping",
      "refused",
    ]);
  });
});
