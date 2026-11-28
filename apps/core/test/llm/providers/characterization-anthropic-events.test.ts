// SPDX-License-Identifier: MIT
/** apps/core/test/llm/providers/characterization-anthropic-events.test.ts — reading of Anthropic stream events: recorded streams with one field altered at a time. */
import "../environnement-fournisseurs";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { lireVecteurs, nativeJsonSpelling } from "../../vecteurs-moteur";
import { FauxServeur } from "../faux-serveur";
import { moteurFrais, urlLlama } from "../moteur-frais";
import type { Moteur } from "../moteur-frais";

type Dict = Record<string, unknown>;

interface Failure {
  name: string;
  message: string;
  status?: number;
  body?: string;
}

/** Base result with `result` fields replaced, or the failure; `events` replaces the base events when given. */
type Expectation = { result?: Dict; events?: unknown[] } | { error: Failure; events?: unknown[] };

interface Case {
  name: string;
  base: "text" | "tools";
  alter: (lines: readonly string[]) => string[];
  expect: Expectation;
}

const RECORDED = lireVecteurs<{ anthropic_flux: { nom: string; lignes: string[] }[] }>(
  "moteur-fournisseurs",
).anthropic_flux;

function recorded(name: string): readonly string[] {
  const stream = RECORDED.find((c) => c.nom === name);
  if (stream === undefined) throw new Error(`recorded stream ${name} is missing`);
  return stream.lignes;
}

const BASES = { text: recorded("texte"), tools: recorded("outils_et_reflexion") };

function usageOf(prompt: number, completion: number, total: number, cacheRead = 0): Dict {
  return {
    prompt_tokens: prompt,
    completion_tokens: completion,
    total_tokens: total,
    cache_read_input_tokens: cacheRead,
    cache_creation_input_tokens: 0,
  };
}

const FS_READ_CALL = {
  id: "toolu_1",
  type: "function",
  function: { name: "fs_read", arguments: '{"path": "a"}' },
};
const FS_READ_EMPTY_ARGS = {
  id: "toolu_1",
  type: "function",
  function: { name: "fs_read", arguments: "{}" },
};
const VIDE_CALL = { id: "call_1", type: "function", function: { name: "vide", arguments: "{}" } };
const THINKING_BLOCK = { type: "thinking", thinking: "je pense", signature: "SIG" };
const REDACTED_BLOCK = { type: "redacted_thinking", data: "xx" };

const FIRST_TOKEN = [["content", "Bon"]];
const SECOND_TOKEN_ONLY = [["content", "jour  "]];
const TOOL_EVENTS_WITHOUT_VIDE = [
  ["thinking", "je pense"],
  ["tool", 0, "fs_read", ""],
  ["tool", 0, "", '{"pa'],
  ["tool", 0, "", 'th": "a"}'],
];
const TOOL_EVENTS_WITHOUT_FIRST_FRAGMENT = [
  ["thinking", "je pense"],
  ["tool", 0, "fs_read", ""],
  ["tool", 0, "", 'th": "a"}'],
  ["tool", 1, "vide", ""],
];

const BASE_RESULTS: Record<Case["base"], { result: Dict; events: unknown[] }> = {
  text: {
    result: {
      content: "Bonjour",
      thinking: "",
      tool_calls: [],
      thinking_blocks: [],
      usage: usageOf(12, 4, 16),
      stop_reason: "end_turn",
      model: "claude-x",
    },
    events: [
      ["content", "Bon"],
      ["content", "jour  "],
    ],
  },
  tools: {
    result: {
      content: "",
      thinking: "je pense",
      tool_calls: [FS_READ_CALL, VIDE_CALL],
      thinking_blocks: [THINKING_BLOCK, REDACTED_BLOCK],
      usage: usageOf(55, 30, 85, 50),
      stop_reason: "tool_use",
      model: "claude-depart",
    },
    events: [...TOOL_EVENTS_WITHOUT_VIDE, ["tool", 1, "vide", ""]],
  },
};

function eventError(message: string, events?: unknown[]): Expectation {
  const error = { name: "ProviderEventError", message };
  return events === undefined ? { error } : { error, events };
}

/** Line `at` with its first `from` replaced by `to`; fails when the recorded line no longer holds `from`. */
function edit(at: number, from: string, to: string): Case["alter"] {
  return (lines) => {
    const line = lines[at];
    if (line === undefined || !line.includes(from)) throw new Error(`line ${at} does not hold ${from}`);
    return lines.map((l, i) => (i === at ? l.replace(from, to) : l));
  };
}

function insert(at: number, ...added: string[]): Case["alter"] {
  return (lines) => [...lines.slice(0, at), ...added, ...lines.slice(at)];
}

function replace(at: number, line: string): Case["alter"] {
  return (lines) => lines.map((l, i) => (i === at ? line : l));
}

function remove(at: number): Case["alter"] {
  return (lines) => lines.filter((_, i) => i !== at);
}

/** Text stream lines: 1 message_start, 3 and 6 text deltas, 7 message_delta, 8 message_stop, 9 a delta after the stop. */
const ENVELOPE: Case[] = [
  { name: "unchanged recorded stream", base: "text", alter: (l) => [...l], expect: {} },
  {
    name: "unknown event type is skipped",
    base: "text",
    alter: insert(6, 'data: {"type": "content_block_flush", "index": 0}'),
    expect: {},
  },
  {
    name: "event without type is skipped",
    base: "text",
    alter: insert(6, 'data: {"index": 0, "delta": {"type": "text_delta", "text": "X"}}'),
    expect: {},
  },
  {
    name: "non-string type is skipped",
    base: "text",
    alter: insert(6, 'data: {"type": 5, "index": 0, "delta": {"type": "text_delta", "text": "X"}}'),
    expect: {},
  },
  {
    name: "inherited member name as type is skipped",
    base: "text",
    alter: insert(6, 'data: {"type": "toString"}'),
    expect: {},
  },
  {
    name: "ping event is skipped",
    base: "text",
    alter: insert(6, "event: ping", 'data: {"type": "ping"}'),
    expect: {},
  },
  {
    name: "JSON null as event",
    base: "text",
    alter: insert(6, "data: null"),
    expect: eventError("Anthropic stream event is not a JSON object", FIRST_TOKEN),
  },
  {
    name: "JSON number as event",
    base: "text",
    alter: insert(6, "data: 5"),
    expect: eventError("Anthropic stream event is not a JSON object", FIRST_TOKEN),
  },
  {
    name: "JSON string as event",
    base: "text",
    alter: insert(6, 'data: "texte"'),
    expect: eventError("Anthropic stream event is not a JSON object", FIRST_TOKEN),
  },
  {
    name: "JSON array as event",
    base: "text",
    alter: insert(6, "data: [1]"),
    expect: eventError("Anthropic stream event is not a JSON object", FIRST_TOKEN),
  },
  {
    name: "truncated JSON line is skipped",
    base: "text",
    alter: replace(3, 'data: {"type": "content_block_delta", "index": 0, "delta": {"type": "text_d'),
    expect: { result: { content: "jour" }, events: SECOND_TOKEN_ONLY },
  },
  {
    name: "JSON line without the data: field is read",
    base: "text",
    alter: insert(
      7,
      '{"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "!"}}',
    ),
    expect: {
      result: { content: "Bonjour  !" },
      events: [
        ["content", "Bon"],
        ["content", "jour  "],
        ["content", "!"],
      ],
    },
  },
  {
    name: "stream without message_stop is read to its end",
    base: "text",
    alter: remove(8),
    expect: {
      result: { content: "Bonjour  jamais" },
      events: [
        ["content", "Bon"],
        ["content", "jour  "],
        ["content", "jamais"],
      ],
    },
  },
  {
    name: "own __proto__ key does not give an event its type",
    base: "text",
    alter: insert(3, 'data: {"__proto__": {"type": "message_stop"}}'),
    expect: {},
  },
  // Changed: a bare NaN or Infinity makes the line no JSON; it is skipped with a trace, as a truncated line is.
  {
    name: "NaN literal in a field the reader ignores",
    base: "text",
    alter: edit(6, '"text": "jour  "', '"text": "jour  ", "extra": NaN'),
    expect: { result: { content: "Bon" }, events: FIRST_TOKEN },
  },
];

const START = '"message": {"model": "claude-x", "usage": {"input_tokens": 12}}';
const NO_INPUT_TOKENS = { result: { usage: usageOf(0, 4, 4) } };
const NO_MESSAGE = { result: { usage: usageOf(0, 4, 4), model: "claude-depart" } };

const MESSAGE_START: Case[] = [
  { name: "message absent", base: "text", alter: edit(1, `, ${START}`, ""), expect: NO_MESSAGE },
  { name: "message null", base: "text", alter: edit(1, START, '"message": null'), expect: NO_MESSAGE },
  {
    name: "message a string",
    base: "text",
    alter: edit(1, START, '"message": "x"'),
    expect: eventError("Anthropic stream event message_start is malformed at message", []),
  },
  {
    name: "message an empty array",
    base: "text",
    alter: edit(1, START, '"message": []'),
    expect: eventError("Anthropic stream event message_start is malformed at message", []),
  },
  {
    name: "model absent",
    base: "text",
    alter: edit(1, '"model": "claude-x", ', ""),
    expect: { result: { model: "claude-depart" } },
  },
  {
    name: "model null",
    base: "text",
    alter: edit(1, '"claude-x"', "null"),
    expect: { result: { model: "claude-depart" } },
  },
  {
    name: "model empty",
    base: "text",
    alter: edit(1, '"claude-x"', '""'),
    expect: { result: { model: "claude-depart" } },
  },
  {
    name: "model a number",
    base: "text",
    alter: edit(1, '"claude-x"', "5"),
    expect: eventError("Anthropic stream event message_start is malformed at message.model", []),
  },
  {
    name: "usage absent",
    base: "text",
    alter: edit(1, ', "usage": {"input_tokens": 12}', ""),
    expect: NO_INPUT_TOKENS,
  },
  {
    name: "usage null",
    base: "text",
    alter: edit(1, '{"input_tokens": 12}', "null"),
    expect: NO_INPUT_TOKENS,
  },
  {
    name: "usage empty",
    base: "text",
    alter: edit(1, '{"input_tokens": 12}', "{}"),
    expect: NO_INPUT_TOKENS,
  },
  {
    name: "usage a string",
    base: "text",
    alter: edit(1, '{"input_tokens": 12}', '"ab"'),
    expect: NO_INPUT_TOKENS,
  },
  {
    name: "usage a number",
    base: "text",
    alter: edit(1, '{"input_tokens": 12}', "5"),
    expect: NO_INPUT_TOKENS,
  },
  {
    name: "usage an array of pairs",
    base: "text",
    alter: edit(1, '{"input_tokens": 12}', '[["input_tokens", 7]]'),
    expect: NO_INPUT_TOKENS,
  },
  {
    name: "usage as documented: nullable cache counts and keys the reader ignores",
    base: "text",
    alter: edit(
      1,
      '{"input_tokens": 12}',
      '{"input_tokens": 12, "cache_creation_input_tokens": null, "cache_read_input_tokens": null, "output_tokens": 1, "service_tier": "standard", "server_tool_use": {"web_search_requests": 0}}',
    ),
    expect: {},
  },
  {
    name: "usage with an own __proto__ key",
    base: "text",
    alter: edit(1, '{"input_tokens": 12}', '{"__proto__": {"output_tokens": 9}, "input_tokens": 12}'),
    expect: {},
  },
];

/** `input_tokens` of message_start written in each form a JSON reader can meet. */
const COUNT_FORMS: [string, string, Expectation][] = [
  ["null", "null", NO_INPUT_TOKENS],
  ["zero", "0", NO_INPUT_TOKENS],
  ["digit text", '"12"', NO_INPUT_TOKENS],
  ["digit text with spaces", '" 12 "', NO_INPUT_TOKENS],
  ["empty text", '""', NO_INPUT_TOKENS],
  ["non-numeric text", '"abc"', NO_INPUT_TOKENS],
  ["400-digit text", `"${"9".repeat(400)}"`, NO_INPUT_TOKENS],
  ["fraction", "12.7", NO_INPUT_TOKENS],
  ["negative", "-5", NO_INPUT_TOKENS],
  // Changed: a bare NaN or Infinity makes the line no JSON; it is skipped with a trace, as a truncated line is.
  ["NaN literal", "NaN", NO_MESSAGE],
  ["Infinity literal", "Infinity", NO_MESSAGE],
  ["number beyond float range", "1e400", NO_INPUT_TOKENS],
  ["huge finite number", "1e300", NO_INPUT_TOKENS],
  ["integer beyond 2^53", "9007199254740993", NO_INPUT_TOKENS],
  ["true", "true", NO_INPUT_TOKENS],
  ["false", "false", NO_INPUT_TOKENS],
  ["empty array", "[]", NO_INPUT_TOKENS],
  ["non-empty array", "[1]", NO_INPUT_TOKENS],
  ["empty object", "{}", NO_INPUT_TOKENS],
  ["non-empty object", '{"n": 1}', NO_INPUT_TOKENS],
];

const COUNTS: Case[] = COUNT_FORMS.map(([form, json, expectation]) => ({
  name: `input_tokens ${form}`,
  base: "text",
  alter: edit(1, '"input_tokens": 12', `"input_tokens": ${json}`),
  expect: expectation,
}));

const DELTA = '"delta": {"stop_reason": "end_turn"}';

const MESSAGE_DELTA: Case[] = [
  {
    name: "later usage with input_tokens null",
    base: "text",
    alter: edit(7, '{"output_tokens": 4}', '{"output_tokens": 4, "input_tokens": null}'),
    expect: {},
  },
  {
    name: "later usage with a cumulative input_tokens",
    base: "text",
    alter: edit(7, '{"output_tokens": 4}', '{"output_tokens": 4, "input_tokens": 20}'),
    expect: { result: { usage: usageOf(20, 4, 24) } },
  },
  {
    name: "later usage absent",
    base: "text",
    alter: edit(7, ', "usage": {"output_tokens": 4}', ""),
    expect: { result: { usage: usageOf(12, 0, 12) } },
  },
  {
    name: "later usage a string",
    base: "text",
    alter: edit(7, '{"output_tokens": 4}', '"x"'),
    expect: { result: { usage: usageOf(12, 0, 12) } },
  },
  {
    name: "later usage with an own __proto__ key",
    base: "text",
    alter: edit(7, '{"output_tokens": 4}', '{"__proto__": {"input_tokens": 99}, "output_tokens": 4}'),
    expect: {},
  },
  {
    name: "output_tokens null",
    base: "text",
    alter: edit(7, '"output_tokens": 4', '"output_tokens": null'),
    expect: { result: { usage: usageOf(12, 0, 12) } },
  },
  {
    name: "output_tokens NaN literal",
    base: "text",
    alter: edit(7, '"output_tokens": 4', '"output_tokens": NaN'),
    // Changed: a bare NaN makes the line no JSON; it is skipped with a trace, as a truncated line is.
    expect: { result: { usage: usageOf(12, 0, 12), stop_reason: "" } },
  },
  {
    name: "delta absent",
    base: "text",
    alter: edit(7, `${DELTA}, `, ""),
    expect: { result: { stop_reason: "" } },
  },
  {
    name: "delta null",
    base: "text",
    alter: edit(7, DELTA, '"delta": null'),
    expect: { result: { stop_reason: "" } },
  },
  {
    name: "delta a string",
    base: "text",
    alter: edit(7, DELTA, '"delta": "x"'),
    expect: eventError("Anthropic stream event message_delta is malformed at delta"),
  },
  {
    name: "stop_reason null",
    base: "text",
    alter: edit(7, '"end_turn"', "null"),
    expect: { result: { stop_reason: "" } },
  },
  {
    name: "stop_reason empty",
    base: "text",
    alter: edit(7, '"end_turn"', '""'),
    expect: { result: { stop_reason: "" } },
  },
  {
    name: "stop_reason a number",
    base: "text",
    alter: edit(7, '"end_turn"', "5"),
    expect: eventError("Anthropic stream event message_delta is malformed at delta.stop_reason"),
  },
  {
    name: "stop_reason refusal",
    base: "text",
    alter: edit(7, '"end_turn"', '"refusal"'),
    expect: { result: { stop_reason: "refusal" } },
  },
];

const VIDE_START = '{"type": "tool_use", "name": "vide"}';
const NO_VIDE_CALL = { result: { tool_calls: [FS_READ_CALL] }, events: TOOL_EVENTS_WITHOUT_VIDE };

/** Tools stream lines: 1 thinking start, 2 thinking delta, 3 signature delta, 4 stop, 5 redacted start, 7 tool_use start, 8 and 9 json deltas, 10 stop, 11 second tool_use start. */
const BLOCK_START: Case[] = [
  {
    name: "server_tool_use block is not a tool call",
    base: "tools",
    alter: edit(
      11,
      VIDE_START,
      '{"type": "server_tool_use", "id": "srvtoolu_1", "name": "web_search", "input": {}}',
    ),
    expect: NO_VIDE_CALL,
  },
  {
    name: "server tool block with its input deltas, then its result block (documented web search)",
    base: "tools",
    alter: insert(
      13,
      'data: {"type": "content_block_start", "index": 4, "content_block": {"type": "server_tool_use", "id": "srvtoolu_1", "name": "web_search", "input": {}}}',
      'data: {"type": "content_block_delta", "index": 4, "delta": {"type": "input_json_delta", "partial_json": "{\\"query\\": \\"m\\"}"}}',
      'data: {"type": "content_block_stop", "index": 4}',
      'data: {"type": "content_block_start", "index": 5, "content_block": {"type": "web_search_tool_result", "tool_use_id": "srvtoolu_1", "content": [{"type": "web_search_result", "title": "t", "url": "https://e.x"}]}}',
      'data: {"type": "content_block_stop", "index": 5}',
    ),
    expect: {},
  },
  {
    name: "unknown block type",
    base: "tools",
    alter: edit(11, VIDE_START, '{"type": "future_block"}'),
    expect: NO_VIDE_CALL,
  },
  {
    name: "content_block absent",
    base: "tools",
    alter: edit(11, `, "content_block": ${VIDE_START}`, ""),
    expect: NO_VIDE_CALL,
  },
  { name: "content_block null", base: "tools", alter: edit(11, VIDE_START, "null"), expect: NO_VIDE_CALL },
  {
    name: "content_block a string",
    base: "tools",
    alter: edit(11, VIDE_START, '"x"'),
    expect: eventError(
      "Anthropic stream event content_block_start is malformed at content_block",
      TOOL_EVENTS_WITHOUT_VIDE,
    ),
  },
  {
    name: "index absent",
    base: "tools",
    alter: edit(7, '"index": 2, ', ""),
    expect: eventError("Anthropic stream event content_block_delta names no open tool block", [
      ["thinking", "je pense"],
      ["tool", 0, "fs_read", ""],
    ]),
  },
  {
    name: "index a digit text",
    base: "tools",
    alter: edit(7, '"index": 2', '"index": "2"'),
    expect: eventError("Anthropic stream event content_block_start is malformed at index", [
      ["thinking", "je pense"],
    ]),
  },
  {
    name: "index null",
    base: "tools",
    alter: edit(7, '"index": 2', '"index": null'),
    expect: eventError("Anthropic stream event content_block_start is malformed at index", [
      ["thinking", "je pense"],
    ]),
  },
  {
    name: "tool id absent",
    base: "tools",
    alter: edit(7, '"id": "toolu_1", ', ""),
    expect: { result: { tool_calls: [{ ...FS_READ_CALL, id: "call_0" }, VIDE_CALL] } },
  },
  {
    name: "tool id null",
    base: "tools",
    alter: edit(7, '"toolu_1"', "null"),
    expect: { result: { tool_calls: [{ ...FS_READ_CALL, id: "call_0" }, VIDE_CALL] } },
  },
  {
    name: "tool id a number",
    base: "tools",
    alter: edit(7, '"toolu_1"', "7"),
    expect: eventError("Anthropic stream event content_block_start is malformed at content_block.id", [
      ["thinking", "je pense"],
    ]),
  },
  {
    name: "tool name absent",
    base: "tools",
    alter: edit(7, ', "name": "fs_read"', ""),
    expect: {
      result: {
        tool_calls: [{ ...FS_READ_CALL, function: { name: "", arguments: '{"path": "a"}' } }, VIDE_CALL],
      },
      events: [
        ["thinking", "je pense"],
        ["tool", 0, "", ""],
        ["tool", 0, "", '{"pa'],
        ["tool", 0, "", 'th": "a"}'],
        ["tool", 1, "vide", ""],
      ],
    },
  },
  {
    name: "tool name a number",
    base: "tools",
    alter: edit(7, '"fs_read"', "5"),
    expect: eventError("Anthropic stream event content_block_start is malformed at content_block.name", [
      ["thinking", "je pense"],
    ]),
  },
  {
    name: "thinking block with initial text",
    base: "tools",
    alter: edit(1, '"thinking": ""', '"thinking": "pre-"'),
    expect: {
      result: { thinking_blocks: [{ ...THINKING_BLOCK, thinking: "pre-je pense" }, REDACTED_BLOCK] },
    },
  },
  {
    name: "thinking block signature a number",
    base: "tools",
    alter: edit(1, '"signature": ""', '"signature": 5'),
    expect: eventError(
      "Anthropic stream event content_block_start is malformed at content_block.signature",
      [],
    ),
  },
  {
    name: "redacted block keeps every key",
    base: "tools",
    alter: edit(5, '"data": "xx"', '"data": "xx", "extra": 1'),
    expect: { result: { thinking_blocks: [THINKING_BLOCK, { ...REDACTED_BLOCK, extra: 1 }] } },
  },
  {
    name: "redacted block with an own __proto__ key",
    base: "tools",
    alter: edit(5, '"data": "xx"', '"data": "xx", "__proto__": {"a": 1}'),
    expect: {
      result: {
        thinking_blocks: [
          THINKING_BLOCK,
          JSON.parse('{"type": "redacted_thinking", "data": "xx", "__proto__": {"a": 1}}'),
        ],
      },
    },
  },
  {
    name: "redacted block without data",
    base: "tools",
    alter: edit(5, ', "data": "xx"', ""),
    expect: { result: { thinking_blocks: [THINKING_BLOCK, { type: "redacted_thinking" }] } },
  },
];

const TEXT_DELTA = 'data: {"type": "content_block_delta", "index": 0';
const NO_FIRST_FRAGMENT = {
  result: { tool_calls: [FS_READ_EMPTY_ARGS, VIDE_CALL], stop_reason: "max_tokens" },
  events: TOOL_EVENTS_WITHOUT_FIRST_FRAGMENT,
};

const BLOCK_DELTA: Case[] = [
  {
    name: "unknown delta type is skipped",
    base: "text",
    alter: insert(
      6,
      `${TEXT_DELTA}, "delta": {"type": "citations_delta", "citation": {"type": "char_location", "cited_text": "x"}}}`,
    ),
    expect: {},
  },
  { name: "delta absent", base: "text", alter: insert(6, `${TEXT_DELTA}}`), expect: {} },
  { name: "delta null", base: "text", alter: insert(6, `${TEXT_DELTA}, "delta": null}`), expect: {} },
  {
    name: "delta a string",
    base: "text",
    alter: insert(6, `${TEXT_DELTA}, "delta": "x"}`),
    expect: eventError("Anthropic stream event content_block_delta is malformed at delta", FIRST_TOKEN),
  },
  {
    name: "own __proto__ key does not give a delta its type",
    base: "text",
    alter: insert(6, `${TEXT_DELTA}, "delta": {"__proto__": {"type": "text_delta", "text": "X"}}}`),
    expect: {},
  },
  {
    name: "text null",
    base: "text",
    alter: edit(3, '"Bon"', "null"),
    expect: { result: { content: "jour" }, events: SECOND_TOKEN_ONLY },
  },
  {
    name: "text empty",
    base: "text",
    alter: edit(3, '"Bon"', '""'),
    expect: { result: { content: "jour" }, events: SECOND_TOKEN_ONLY },
  },
  {
    name: "text absent",
    base: "text",
    alter: edit(3, ', "text": "Bon"', ""),
    expect: { result: { content: "jour" }, events: SECOND_TOKEN_ONLY },
  },
  {
    name: "text a number",
    base: "text",
    alter: edit(3, '"Bon"', "5"),
    expect: eventError("Anthropic stream event content_block_delta is malformed at delta.text", []),
  },
  {
    name: "thinking a number",
    base: "tools",
    alter: edit(2, '"je pense"', "5"),
    expect: eventError("Anthropic stream event content_block_delta is malformed at delta.thinking", []),
  },
  {
    name: "thinking null",
    base: "tools",
    alter: edit(2, '"je pense"', "null"),
    expect: {
      result: { thinking: "", thinking_blocks: [{ ...THINKING_BLOCK, thinking: "" }, REDACTED_BLOCK] },
      events: [...TOOL_EVENTS_WITHOUT_VIDE.slice(1), ["tool", 1, "vide", ""]],
    },
  },
  {
    name: "signature null",
    base: "tools",
    alter: edit(3, '"SIG"', "null"),
    expect: { result: { thinking_blocks: [{ ...THINKING_BLOCK, signature: "" }, REDACTED_BLOCK] } },
  },
  {
    name: "signature a number",
    base: "tools",
    alter: edit(3, '"SIG"', "5"),
    expect: eventError("Anthropic stream event content_block_delta is malformed at delta.signature", [
      ["thinking", "je pense"],
    ]),
  },
  { name: "partial_json null", base: "tools", alter: edit(8, '"{\\"pa"', "null"), expect: NO_FIRST_FRAGMENT },
  {
    name: "partial_json a number",
    base: "tools",
    alter: edit(8, '"{\\"pa"', "5"),
    expect: eventError("Anthropic stream event content_block_delta is malformed at delta.partial_json", [
      ["thinking", "je pense"],
      ["tool", 0, "fs_read", ""],
    ]),
  },
  {
    name: "input_json_delta index absent",
    base: "tools",
    alter: edit(8, '"index": 2, ', ""),
    expect: eventError("Anthropic stream event content_block_delta names no open tool block", [
      ["thinking", "je pense"],
      ["tool", 0, "fs_read", ""],
    ]),
  },
  {
    name: "input_json_delta index a digit text",
    base: "tools",
    alter: edit(8, '"index": 2', '"index": "2"'),
    expect: eventError("Anthropic stream event content_block_delta is malformed at index", [
      ["thinking", "je pense"],
      ["tool", 0, "fs_read", ""],
    ]),
  },
];

const BLOCK_STOP: Case[] = [
  {
    name: "tool block stopped twice",
    base: "tools",
    alter: insert(11, 'data: {"type": "content_block_stop", "index": 2}'),
    expect: {},
  },
  {
    name: "thinking block stopped twice",
    base: "tools",
    alter: insert(5, 'data: {"type": "content_block_stop", "index": 0}'),
    expect: {},
  },
  {
    name: "stop index absent",
    base: "tools",
    alter: edit(10, ', "index": 2', ""),
    expect: { result: { tool_calls: [VIDE_CALL] } },
  },
  {
    name: "stop for an index never started",
    base: "tools",
    alter: insert(13, 'data: {"type": "content_block_stop", "index": 9}'),
    expect: {},
  },
];

/** Deltas whose index has no open block, and a delta without index. */
const BLOCK_LIFECYCLE: Case[] = [
  {
    name: "text delta for an index never started",
    base: "text",
    alter: insert(
      6,
      `${TEXT_DELTA.replace('"index": 0', '"index": 5')}, "delta": {"type": "text_delta", "text": "X"}}`,
    ),
    expect: {
      result: { content: "BonXjour" },
      events: [
        ["content", "Bon"],
        ["content", "X"],
        ["content", "jour  "],
      ],
    },
  },
  { name: "text delta without index", base: "text", alter: edit(3, '"index": 0, ', ""), expect: {} },
  {
    name: "text delta on a block of unknown kind",
    base: "text",
    alter: insert(
      6,
      'data: {"type": "content_block_start", "index": 5, "content_block": {"type": "future_block"}}',
      'data: {"type": "content_block_delta", "index": 5, "delta": {"type": "text_delta", "text": "X"}}',
    ),
    expect: {
      result: { content: "BonXjour" },
      events: [
        ["content", "Bon"],
        ["content", "X"],
        ["content", "jour  "],
      ],
    },
  },
  {
    name: "text delta after a start without a block",
    base: "text",
    alter: insert(
      6,
      'data: {"type": "content_block_start", "index": 5}',
      'data: {"type": "content_block_delta", "index": 5, "delta": {"type": "text_delta", "text": "X"}}',
    ),
    expect: {
      result: { content: "BonXjour" },
      events: [
        ["content", "Bon"],
        ["content", "X"],
        ["content", "jour  "],
      ],
    },
  },
  {
    name: "thinking delta for an index never started",
    base: "tools",
    alter: insert(
      4,
      'data: {"type": "content_block_delta", "index": 7, "delta": {"type": "thinking_delta", "thinking": " encore"}}',
    ),
    expect: {
      result: { thinking: "je pense encore" },
      events: [
        ["thinking", "je pense"],
        ["thinking", " encore"],
        ...TOOL_EVENTS_WITHOUT_VIDE.slice(1),
        ["tool", 1, "vide", ""],
      ],
    },
  },
  {
    name: "thinking delta after its block stopped",
    base: "tools",
    alter: insert(
      5,
      'data: {"type": "content_block_delta", "index": 0, "delta": {"type": "thinking_delta", "thinking": " encore"}}',
    ),
    expect: {
      result: {
        thinking: "je pense encore",
        thinking_blocks: [{ ...THINKING_BLOCK, thinking: "je pense encore" }, REDACTED_BLOCK],
      },
      events: [
        ["thinking", "je pense"],
        ["thinking", " encore"],
        ...TOOL_EVENTS_WITHOUT_VIDE.slice(1),
        ["tool", 1, "vide", ""],
      ],
    },
  },
  {
    name: "json delta after its block stopped",
    base: "tools",
    alter: insert(
      11,
      'data: {"type": "content_block_delta", "index": 2, "delta": {"type": "input_json_delta", "partial_json": "x"}}',
    ),
    expect: eventError(
      "Anthropic stream event content_block_delta names no open tool block",
      TOOL_EVENTS_WITHOUT_VIDE,
    ),
  },
  {
    name: "signature delta for an index never started",
    base: "tools",
    alter: insert(
      4,
      'data: {"type": "content_block_delta", "index": 7, "delta": {"type": "signature_delta", "signature": "Z"}}',
    ),
    expect: {},
  },
];

/** `error` event inserted after the first text delta. */
function streamError(error: string, extra = ""): Case["alter"] {
  return insert(4, "event: error", `data: {"type": "error", "error": ${error}${extra}}`);
}

function providerFailure(status: number, message: string, body: string): Expectation {
  return { error: { name: "ProviderError", message, status, body }, events: FIRST_TOKEN };
}

const DOCUMENTED_ERRORS: [string, number][] = [
  ["invalid_request_error", 400],
  ["authentication_error", 401],
  ["billing_error", 402],
  ["permission_error", 403],
  ["not_found_error", 404],
  ["request_too_large", 413],
  ["rate_limit_error", 429],
  ["api_error", 500],
  ["timeout_error", 504],
  ["overloaded_error", 529],
];

const ERRORS: Case[] = [
  ...DOCUMENTED_ERRORS.map(([type, status]): Case => ({
    name: `documented error ${type}`,
    base: "text",
    alter: streamError(`{"type": "${type}", "message": "Some message"}`),
    expect: providerFailure(
      status,
      `Anthropic stream error (${type}): Some message`,
      `{"type": "error", "error": {"type": "${type}", "message": "Some message"}}`,
    ),
  })),
  {
    name: "error with a request_id",
    base: "text",
    alter: streamError(
      '{"type": "api_error", "message": "Internal server error"}',
      ', "request_id": "req_011"',
    ),
    expect: providerFailure(
      500,
      "Anthropic stream error (api_error): Internal server error",
      '{"type": "error", "error": {"type": "api_error", "message": "Internal server error"}, "request_id": "req_011"}',
    ),
  },
  {
    name: "error citing a too long prompt",
    base: "text",
    alter: streamError(
      '{"type": "invalid_request_error", "message": "prompt is too long: 210000 tokens > 200000 maximum"}',
    ),
    expect: providerFailure(
      400,
      "Anthropic stream error (invalid_request_error): prompt is too long: 210000 tokens > 200000 maximum",
      '{"type": "error", "error": {"type": "invalid_request_error", "message": "prompt is too long: 210000 tokens > 200000 maximum"}}',
    ),
  },
  {
    name: "error message with non-ASCII text",
    base: "text",
    alter: streamError('{"type": "api_error", "message": "échec"}'),
    expect: providerFailure(
      500,
      "Anthropic stream error (api_error): échec",
      '{"type": "error", "error": {"type": "api_error", "message": "échec"}}',
    ),
  },
  {
    name: "error a string",
    base: "text",
    alter: streamError('"texte brut"'),
    expect: providerFailure(
      500,
      "Anthropic stream error (500): texte brut",
      '{"type": "error", "error": "texte brut"}',
    ),
  },
  {
    name: "error absent",
    base: "text",
    alter: insert(4, 'data: {"type": "error"}'),
    expect: providerFailure(500, "Anthropic stream error (500): {}", '{"type": "error"}'),
  },
  {
    name: "error null",
    base: "text",
    alter: streamError("null"),
    expect: providerFailure(500, "Anthropic stream error (500): {}", '{"type": "error", "error": null}'),
  },
  {
    name: "error empty",
    base: "text",
    alter: streamError("{}"),
    expect: providerFailure(500, "Anthropic stream error (500): {}", '{"type": "error", "error": {}}'),
  },
  {
    name: "error without type",
    base: "text",
    alter: streamError('{"message": "m"}'),
    expect: providerFailure(
      500,
      "Anthropic stream error (500): m",
      '{"type": "error", "error": {"message": "m"}}',
    ),
  },
  {
    name: "error without message",
    base: "text",
    alter: streamError('{"type": "api_error"}'),
    expect: providerFailure(
      500,
      'Anthropic stream error (api_error): {"type":"api_error"}',
      '{"type": "error", "error": {"type": "api_error"}}',
    ),
  },
  {
    name: "error with an empty message",
    base: "text",
    alter: streamError('{"type": "api_error", "message": ""}'),
    expect: providerFailure(
      500,
      'Anthropic stream error (api_error): {"type":"api_error","message":""}',
      '{"type": "error", "error": {"type": "api_error", "message": ""}}',
    ),
  },
  {
    name: "error with an empty type",
    base: "text",
    alter: streamError('{"type": "", "message": "m"}'),
    expect: providerFailure(
      500,
      "Anthropic stream error (500): m",
      '{"type": "error", "error": {"type": "", "message": "m"}}',
    ),
  },
  {
    name: "error type a number",
    base: "text",
    alter: streamError('{"type": 5, "message": "m"}'),
    expect: providerFailure(
      500,
      "Anthropic stream error (500): m",
      '{"type": "error", "error": {"type": 5, "message": "m"}}',
    ),
  },
  {
    name: "error message a number",
    base: "text",
    alter: streamError('{"type": "api_error", "message": 5}'),
    expect: providerFailure(
      500,
      'Anthropic stream error (api_error): {"type":"api_error","message":5}',
      '{"type": "error", "error": {"type": "api_error", "message": 5}}',
    ),
  },
  {
    name: "error a number",
    base: "text",
    alter: streamError("5"),
    expect: providerFailure(500, "Anthropic stream error (500): 5", '{"type": "error", "error": 5}'),
  },
  {
    name: "error an array",
    base: "text",
    alter: streamError('[1, "a"]'),
    expect: providerFailure(
      500,
      'Anthropic stream error (500): [1,"a"]',
      '{"type": "error", "error": [1, "a"]}',
    ),
  },
];

let m: Moteur;
let s: FauxServeur;

beforeAll(async () => {
  s = await FauxServeur.demarrer();
  m = await moteurFrais(urlLlama("http://127.0.0.1:1"));
});

afterAll(async () => {
  await m.fermer();
  await s.arreter();
});

function failureOf(e: unknown): Failure {
  if (!(e instanceof Error)) throw new Error(`not an Error: ${String(e)}`);
  const failure: Failure = { name: e.name, message: e.message };
  if (e instanceof m.client.HTTPStatusError) {
    failure.status = e.response.statusCode;
    failure.body = e.response.text;
  }
  return failure;
}

async function replay(
  lines: readonly string[],
): Promise<{ result?: Dict; error?: Failure; events: unknown[] }> {
  s.route("POST /v1/messages", (_q, rep) => {
    rep.writeHead(200, { "content-type": "text/event-stream" });
    rep.end(lines.map((l) => `${l}\n\n`).join(""));
  });
  const events: unknown[] = [];
  try {
    const result = await m.anthropic.consumeStream(
      { baseUrl: s.url, apiKey: "k", model: "" },
      { model: "claude-depart" },
      {
        onContentToken: (t) => void events.push(["content", t]),
        onThinkingToken: (t) => void events.push(["thinking", t]),
        onToolCallDelta: (i, n, a) => void events.push(["tool", i, n, a]),
      },
    );
    return { result, events };
  } catch (e) {
    return { error: failureOf(e), events };
  }
}

function check(c: Case): () => Promise<void> {
  return async () => {
    const base = BASE_RESULTS[c.base];
    const got = await replay(c.alter(BASES[c.base]));
    if ("error" in c.expect) {
      expect(got.result).toBeUndefined();
      expect(nativeJsonSpelling(got.error)).toEqual(nativeJsonSpelling(c.expect.error));
    } else {
      expect(got.error).toBeUndefined();
      expect(got.result).toEqual({ ...base.result, ...c.expect.result });
    }
    expect(got.events).toEqual(c.expect.events ?? base.events);
  };
}

for (const [group, cases] of [
  ["lines and envelope", ENVELOPE],
  ["message_start", MESSAGE_START],
  ["token counts", COUNTS],
  ["message_delta", MESSAGE_DELTA],
  ["content_block_start", BLOCK_START],
  ["content_block_delta", BLOCK_DELTA],
  ["content_block_stop", BLOCK_STOP],
  ["block lifecycle", BLOCK_LIFECYCLE],
  ["error events", ERRORS],
] as const)
  describe(`Anthropic stream events: ${group}`, () => {
    for (const c of cases) it(c.name, check(c));
  });
