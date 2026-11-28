// SPDX-License-Identifier: MIT
/** apps/core/test/llm/providers/characterization-openai-chunks.test.ts — reading of the control and content fields of OpenAI-compatible stream chunks today: recorded streams with one field altered at a time. */
import "../environnement-fournisseurs";

import {
  ABSENT,
  CONTENT,
  CONTENT_SKIPPED,
  CONTEXT_EXCEEDED,
  DELTA,
  ERROR_OBJECT,
  FIRST_REASONING_SKIPPED,
  FN,
  FRAGMENT_OPENS_A_CALL,
  FRAGMENT_SKIPPED,
  GENERATED_ID,
  HEAD,
  LLAMA_ID,
  NAME_SKIPPED,
  NO_COMPLETION_ID,
  NO_FINISH,
  OPENAI_HEAD,
  OPENING_ON_ANOTHER_INDEX,
  OPENING_SKIPPED,
  SAME,
  TOOL,
  VLLM_FIRST_REASONING_SKIPPED,
  atLine4,
  call,
  chain,
  data,
  describeReplays,
  failsAtFinish,
  failsAtFirstChunk,
  failsAtFragment,
  failsAtToolOpening,
  failsBeforeContent,
  refused,
  insert,
  llamaChunk,
  onEveryChunk,
  raw,
  remove,
  replace,
  rows,
  secondCall,
  set,
  splice,
  streamFailure,
  table,
  tick,
} from "./openai-streams";
import type { Case } from "./openai-streams";

const CASES: Case[] = [];

rows(CASES, "bases", "llamacpp", [["llamacpp stream unchanged", (l) => [...l], SAME]]);

rows(CASES, "bases", "vllm", [["vllm stream unchanged", (l) => [...l], SAME]]);

rows(CASES, "bases", "sglang", [["sglang stream unchanged", (l) => [...l], SAME]]);

rows(CASES, "bases", "openai", [["openai stream unchanged", (l) => [...l], SAME]]);

rows(CASES, "lines", "llamacpp", [
  ["blank and comment lines", insert(4, "", "   ", ": ping", ": OPENROUTER PROCESSING"), SAME],
  ["event, id and retry fields", insert(4, "event: message", "id: 7", "retry: 1000"), SAME],
  ["[DONE] mid-stream", insert(4, "data: [DONE]"), SAME],
  ["[DONE] without the space", insert(4, "data:[DONE]"), SAME],
  [
    "chunk after [DONE]",
    insert(11, llamaChunk({ content: "!" })),
    { result: { content: "Je regarde!" }, events: splice("llamacpp", 7, 0, ["content", "!"]) },
  ],
  ["truncated JSON", replace(4, 'data: {"choices": [{"delta": {"content": "Je re'), CONTENT_SKIPPED],
  ["data: without the space", atLine4((x) => `data:${x.slice(6)}`), SAME],
  ["JSON null", insert(4, "data: null"), SAME],
  ["JSON true", insert(4, "data: true"), SAME],
  [
    "chunk with an own __proto__ key only",
    insert(4, 'data: {"__proto__": {"choices": [{"delta": {"content": "X"}}]}}'),
    SAME,
  ],
  // Changed: a bare NaN or Infinity makes the line no JSON; it is skipped with a trace, as a truncated line is.
  ["NaN literal in a field the reader ignores", set(4, ["created"], raw("NaN")), CONTENT_SKIPPED],
  ["unknown top-level field", set(4, ["x_groq"], { id: "req_1" }), SAME],
  ["chunk of another kind", insert(4, data({ object: "chat.completion.heartbeat" })), SAME],
  [
    "stream cut before finish and usage",
    (l) => l.slice(0, 8),
    { result: { usage: {}, timings: tick(19), finish_reason: null } },
  ],
  [
    "empty stream",
    () => [],
    {
      result: {
        content: "",
        thinking: "",
        tool_calls: [],
        usage: {},
        timings: {},
        finish_reason: null,
        pre_emitted: false,
        completion_id: null,
        progress: {},
      },
      events: [],
    },
  ],
]);

rows(CASES, "error line", "llamacpp", [
  [
    "nested error null",
    insert(4, 'error: {"error": null}'),
    failsBeforeContent(streamFailure(500, "erreur de flux", '{"error": {"message": "erreur de flux"}}')),
  ],
  [
    "empty",
    insert(4, "error:"),
    failsBeforeContent(streamFailure(500, "erreur de flux", '{"error": {"message": "erreur de flux"}}')),
  ],
  [
    "JSON number",
    insert(4, "error: 5"),
    failsBeforeContent(streamFailure(500, "5", '{"error": {"message": "5"}}')),
  ],
  [
    "JSON array",
    insert(4, "error: [1]"),
    failsBeforeContent(streamFailure(500, "[1]", '{"error": {"message": "[1]"}}')),
  ],
  [
    "event: error then data",
    insert(4, "event: error", data({ error: ERROR_OBJECT })),
    failsBeforeContent(CONTEXT_EXCEEDED),
  ],
]);

table(
  CASES,
  "error field of a chunk without choices",
  "llamacpp",
  (v) => insert(4, data(v === ABSENT ? HEAD : { ...HEAD, error: v })),
  {
    absent: SAME,
    null: SAME,
    "empty text": SAME,
    text: failsBeforeContent(streamFailure(500, "x", '{"error": {"message": "x"}}')),
    zero: SAME,
    integer: failsBeforeContent(streamFailure(500, "5", '{"error": {"message": "5"}}')),
    true: failsBeforeContent(streamFailure(500, "true", '{"error": {"message": "true"}}')),
    false: SAME,
    "empty array": SAME,
    array: failsBeforeContent(streamFailure(500, '[1,"a"]', '{"error": {"message": "[1,\\"a\\"]"}}')),
    "empty object": SAME,
    object: failsBeforeContent(streamFailure(500, "erreur de flux", '{"error": {"a": 1}}')),
    // Changed: a bare NaN or Infinity makes the line no JSON; it is skipped with a trace, as a truncated line is.
    "NaN literal": SAME,
    "own __proto__ key": failsBeforeContent(
      streamFailure(500, "erreur de flux", '{"error": {"__proto__": {"a": 1}}}'),
    ),
  },
);

rows(CASES, "error field", "llamacpp", [
  [
    "with empty choices",
    insert(4, data({ error: ERROR_OBJECT, choices: [] })),
    failsBeforeContent(CONTEXT_EXCEEDED),
  ],
  [
    "with null choices",
    insert(4, data({ error: ERROR_OBJECT, choices: null })),
    failsBeforeContent(CONTEXT_EXCEEDED),
  ],
  [
    "with choices an empty object",
    insert(4, data({ error: ERROR_OBJECT, choices: {} })),
    failsBeforeContent(CONTEXT_EXCEEDED),
  ],
  [
    "with choices a number",
    insert(4, data({ error: ERROR_OBJECT, choices: 5 })),
    failsBeforeContent(refused("choices")),
  ],
  [
    "with usage",
    insert(4, data({ error: ERROR_OBJECT, usage: { prompt_tokens: 3 } })),
    failsBeforeContent(CONTEXT_EXCEEDED),
  ],
]);

rows(CASES, "error field", "vllm", [
  [
    "vLLM shape",
    insert(
      10,
      data({ error: { object: "error", message: "boom", type: "BadRequestError", param: null, code: 400 } }),
    ),
    {
      result: { content: "Je", tool_calls: [], usage: {}, timings: {}, finish_reason: null },
      events: [
        ["thinking", "Je"],
        ["thinking", " "],
        ["thinking", "lis"],
        ["thinking", " "],
        ["thinking", "le"],
        ["thinking", " "],
        ["thinking", "fichie"],
        ["thinking", "r."],
        ["content", "Je"],
      ],
      error: streamFailure(
        400,
        "boom",
        '{"error": {"object": "error", "message": "boom", "type": "BadRequestError", "param": null, "code": 400}}',
      ),
    },
  ],
]);

rows(CASES, "error field", "openai", [
  [
    "with choices and finish_reason error (OpenRouter)",
    chain(
      remove(5),
      insert(
        5,
        data({
          ...OPENAI_HEAD,
          error: { code: "server_error", message: "upstream" },
          choices: [{ index: 0, delta: { content: "" }, finish_reason: "error" }],
        }),
      ),
    ),
    { result: { finish_reason: "error" } },
  ],
]);

table(CASES, "chunk id on every chunk", "llamacpp", (v) => onEveryChunk(["id"], v), {
  absent: NO_COMPLETION_ID,
  null: NO_COMPLETION_ID,
  "empty text": NO_COMPLETION_ID,
  integer: failsAtFirstChunk(refused("id")),
  true: failsAtFirstChunk(refused("id")),
  object: failsAtFirstChunk(refused("id")),
  "own __proto__ key": failsAtFirstChunk(refused("id")),
});

rows(CASES, "chunk id", "llamacpp", [
  ["a second id later", set(4, ["id"], "chatcmpl-other"), SAME],
  [
    "first id on a later chunk",
    chain(set(0, ["id"], ABSENT), set(1, ["id"], ABSENT), set(2, ["id"], ABSENT)),
    SAME,
  ],
]);

table(CASES, "id_slot of the chunk", "llamacpp", (v) => set(4, ["id_slot"], v), {
  null: SAME,
  zero: { slot: "0" },
  integer: { slot: "5" },
  "digit text": SAME,
  fraction: SAME,
  true: SAME,
  object: SAME,
  // Changed: a bare NaN or Infinity makes the line no JSON; it is skipped with a trace, as a truncated line is.
  "NaN literal": CONTENT_SKIPPED,
});

table(CASES, "id_slot of the choice", "llamacpp", (v) => set(4, ["choices", 0, "id_slot"], v), {
  null: SAME,
  integer: { slot: "5" },
  "digit text": SAME,
  true: SAME,
});

table(CASES, "choices of a content chunk", "llamacpp", (v) => set(4, ["choices"], v), {
  absent: CONTENT_SKIPPED,
  null: CONTENT_SKIPPED,
  "empty text": failsBeforeContent(refused("choices")),
  text: failsBeforeContent(refused("choices")),
  zero: failsBeforeContent(refused("choices")),
  integer: failsBeforeContent(refused("choices")),
  true: failsBeforeContent(refused("choices")),
  false: failsBeforeContent(refused("choices")),
  "empty array": CONTENT_SKIPPED,
  array: failsBeforeContent(refused("choices.0")),
  "empty object": failsBeforeContent(refused("choices")),
  object: failsBeforeContent(refused("choices")),
  // Changed: a bare NaN or Infinity makes the line no JSON; it is skipped with a trace, as a truncated line is.
  "NaN literal": CONTENT_SKIPPED,
  "own __proto__ key": failsBeforeContent(refused("choices")),
});

rows(CASES, "choices", "llamacpp", [
  ["first choice null", set(4, ["choices"], [null]), failsBeforeContent(refused("choices.0"))],
  ["first choice a number", set(4, ["choices"], [5]), failsBeforeContent(refused("choices.0"))],
  ["first choice a text", set(4, ["choices"], ["x"]), failsBeforeContent(refused("choices.0"))],
  ["first choice an array", set(4, ["choices"], [[]]), failsBeforeContent(refused("choices.0"))],
  ["first choice empty", set(4, ["choices"], [{}]), CONTENT_SKIPPED],
  ["second choice malformed", set(4, ["choices", 1], 5), SAME],
  ["second choice with content", set(4, ["choices", 1], { index: 1, delta: { content: "AUTRE" } }), SAME],
  ["choice index 1", set(4, ["choices", 0, "index"], 1), SAME],
  ["unknown choice field", set(4, ["choices", 0, "matched_stop"], 151645), SAME],
]);

table(CASES, "finish_reason", "llamacpp", (v) => set(8, ["choices", 0, "finish_reason"], v), {
  absent: NO_FINISH,
  null: NO_FINISH,
  "empty text": NO_FINISH,
  text: { result: { finish_reason: "x" } },
  "digit text": { result: { finish_reason: "12" } },
  zero: failsAtFinish(refused("choices.0.finish_reason")),
  integer: failsAtFinish(refused("choices.0.finish_reason")),
  true: failsAtFinish(refused("choices.0.finish_reason")),
  false: failsAtFinish(refused("choices.0.finish_reason")),
  "empty array": failsAtFinish(refused("choices.0.finish_reason")),
  array: failsAtFinish(refused("choices.0.finish_reason")),
  "empty object": failsAtFinish(refused("choices.0.finish_reason")),
  object: failsAtFinish(refused("choices.0.finish_reason")),
  // Changed: a bare NaN or Infinity makes the line no JSON; it is skipped with a trace, as a truncated line is.
  "NaN literal": NO_FINISH,
});

rows(CASES, "finish_reason values", "llamacpp", [
  ["stop", set(8, ["choices", 0, "finish_reason"], "stop"), { result: { finish_reason: "stop" } }],
  ["length", set(8, ["choices", 0, "finish_reason"], "length"), { result: { finish_reason: "length" } }],
  [
    "content_filter",
    set(8, ["choices", 0, "finish_reason"], "content_filter"),
    { result: { finish_reason: "content_filter" } },
  ],
  [
    "eos_token",
    set(8, ["choices", 0, "finish_reason"], "eos_token"),
    { result: { finish_reason: "eos_token" } },
  ],
  ["error", set(8, ["choices", 0, "finish_reason"], "error"), { result: { finish_reason: "error" } }],
  ["a later null keeps it", set(9, ["choices"], [{ index: 0, delta: {}, finish_reason: null }]), SAME],
  [
    "a later value replaces it",
    set(9, ["choices"], [{ index: 0, delta: {}, finish_reason: "length" }]),
    { result: { finish_reason: "length" } },
  ],
  ["on the content chunk", set(4, ["choices", 0, "finish_reason"], "stop"), SAME],
]);

table(CASES, "delta", "llamacpp", (v) => set(4, DELTA, v), {
  absent: CONTENT_SKIPPED,
  null: CONTENT_SKIPPED,
  "empty text": failsBeforeContent(refused("choices.0.delta")),
  text: failsBeforeContent(refused("choices.0.delta")),
  zero: failsBeforeContent(refused("choices.0.delta")),
  integer: failsBeforeContent(refused("choices.0.delta")),
  true: failsBeforeContent(refused("choices.0.delta")),
  false: failsBeforeContent(refused("choices.0.delta")),
  "empty array": failsBeforeContent(refused("choices.0.delta")),
  array: failsBeforeContent(refused("choices.0.delta")),
  "empty object": CONTENT_SKIPPED,
  object: CONTENT_SKIPPED,
  // Changed: a bare NaN or Infinity makes the line no JSON; it is skipped with a trace, as a truncated line is.
  "NaN literal": CONTENT_SKIPPED,
  "own __proto__ key": CONTENT_SKIPPED,
});

rows(CASES, "delta fields", "llamacpp", [
  ["role only", set(4, DELTA, { role: "assistant" }), CONTENT_SKIPPED],
  ["unknown field", set(4, [...DELTA, "refusal"], null), SAME],
  [
    "SGLang nulls",
    set(4, DELTA, { role: null, content: "Je regarde", reasoning_content: null, tool_calls: null }),
    SAME,
  ],
]);

table(CASES, "content", "llamacpp", (v) => set(4, CONTENT, v), {
  absent: CONTENT_SKIPPED,
  null: CONTENT_SKIPPED,
  "empty text": CONTENT_SKIPPED,
  text: { result: { content: "x" }, events: splice("llamacpp", 3, 1, ["content", "x"]) },
  "digit text": { result: { content: "12" }, events: splice("llamacpp", 3, 1, ["content", "12"]) },
  zero: failsBeforeContent(refused("choices.0.delta.content")),
  integer: failsBeforeContent(refused("choices.0.delta.content")),
  fraction: failsBeforeContent(refused("choices.0.delta.content")),
  true: failsBeforeContent(refused("choices.0.delta.content")),
  false: failsBeforeContent(refused("choices.0.delta.content")),
  "empty array": failsBeforeContent(refused("choices.0.delta.content")),
  array: failsBeforeContent(refused("choices.0.delta.content")),
  "empty object": failsBeforeContent(refused("choices.0.delta.content")),
  object: failsBeforeContent(refused("choices.0.delta.content")),
  // Changed: a bare NaN or Infinity makes the line no JSON; it is skipped with a trace, as a truncated line is.
  "NaN literal": CONTENT_SKIPPED,
  "own __proto__ key": failsBeforeContent(refused("choices.0.delta.content")),
});

rows(CASES, "content text", "llamacpp", [
  [
    "think tags",
    set(4, CONTENT, "<think>écho</think>réponse"),
    {
      result: { content: "échoréponse", rerouted: 4 },
      events: splice("llamacpp", 3, 1, ["content", "écho"], ["content", "réponse"]),
    },
  ],
  [
    "open think tag at the end",
    set(4, CONTENT, "Je <think>pense"),
    {
      result: { content: "Je pense", in_think: true, rerouted: 5 },
      events: splice("llamacpp", 3, 1, ["content", "Je "], ["content", "pense"]),
    },
  ],
  [
    "content and reasoning in one delta",
    set(4, [...DELTA, "reasoning_content"], "aussi"),
    {
      result: { thinking: "Je lis le fichier.aussi" },
      events: splice("llamacpp", 3, 0, ["thinking", "aussi"]),
    },
  ],
  [
    "lone surrogate escape",
    set(4, CONTENT, raw('"a\\ud83d"')),
    { result: { content: "a\ud83d" }, events: splice("llamacpp", 3, 1, ["content", "a\ud83d"]) },
  ],
]);

table(CASES, "reasoning_content", "llamacpp", (v) => set(2, [...DELTA, "reasoning_content"], v), {
  absent: FIRST_REASONING_SKIPPED,
  null: FIRST_REASONING_SKIPPED,
  "empty text": FIRST_REASONING_SKIPPED,
  text: { result: { thinking: "x le fichier." }, events: splice("llamacpp", 1, 1, ["thinking", "x"]) },
  zero: FIRST_REASONING_SKIPPED,
  integer: FIRST_REASONING_SKIPPED,
  true: FIRST_REASONING_SKIPPED,
  "empty array": FIRST_REASONING_SKIPPED,
  array: FIRST_REASONING_SKIPPED,
  "empty object": FIRST_REASONING_SKIPPED,
  object: FIRST_REASONING_SKIPPED,
  "NaN literal": FIRST_REASONING_SKIPPED,
});

table(CASES, "reasoning (vLLM)", "vllm", (v) => set(1, [...DELTA, "reasoning"], v), {
  absent: VLLM_FIRST_REASONING_SKIPPED,
  null: VLLM_FIRST_REASONING_SKIPPED,
  "empty text": VLLM_FIRST_REASONING_SKIPPED,
  integer: VLLM_FIRST_REASONING_SKIPPED,
  true: VLLM_FIRST_REASONING_SKIPPED,
  array: VLLM_FIRST_REASONING_SKIPPED,
  object: VLLM_FIRST_REASONING_SKIPPED,
});

rows(CASES, "reasoning fields", "vllm", [
  [
    "both fields, reasoning_content first",
    set(1, [...DELTA, "reasoning_content"], "Autre"),
    { result: { thinking: "Autre lis le fichier." }, events: splice("vllm", 0, 1, ["thinking", "Autre"]) },
  ],
  ["reasoning_content empty, reasoning text", set(1, [...DELTA, "reasoning_content"], ""), SAME],
  ["reasoning_content not text, reasoning text", set(1, [...DELTA, "reasoning_content"], 5), SAME],
]);

rows(CASES, "reasoning fields", "llamacpp", [
  [
    "reasoning after content",
    insert(5, llamaChunk({ reasoning_content: "tard" })),
    {
      result: { thinking: "Je lis le fichier.tard" },
      events: splice("llamacpp", 4, 0, ["thinking", "tard"]),
    },
  ],
]);

table(CASES, "tool_calls", "llamacpp", (v) => set(5, [...DELTA, "tool_calls"], v), {
  absent: OPENING_SKIPPED,
  null: OPENING_SKIPPED,
  "empty text": failsAtToolOpening(refused("choices.0.delta.tool_calls")),
  text: failsAtToolOpening(refused("choices.0.delta.tool_calls")),
  zero: failsAtToolOpening(refused("choices.0.delta.tool_calls")),
  integer: failsAtToolOpening(refused("choices.0.delta.tool_calls")),
  fraction: failsAtToolOpening(refused("choices.0.delta.tool_calls")),
  true: failsAtToolOpening(refused("choices.0.delta.tool_calls")),
  false: failsAtToolOpening(refused("choices.0.delta.tool_calls")),
  "empty array": OPENING_SKIPPED,
  array: failsAtToolOpening(refused("choices.0.delta.tool_calls.0")),
  "empty object": failsAtToolOpening(refused("choices.0.delta.tool_calls")),
  object: failsAtToolOpening(refused("choices.0.delta.tool_calls")),
  // Changed: a bare NaN or Infinity makes the line no JSON; it is skipped with a trace, as a truncated line is.
  "NaN literal": OPENING_SKIPPED,
});

table(CASES, "tool call fragment", "llamacpp", (v) => set(6, TOOL, v), {
  null: failsAtFragment(refused("choices.0.delta.tool_calls.0")),
  text: failsAtFragment(refused("choices.0.delta.tool_calls.0")),
  integer: failsAtFragment(refused("choices.0.delta.tool_calls.0")),
  true: failsAtFragment(refused("choices.0.delta.tool_calls.0")),
  "empty array": failsAtFragment(refused("choices.0.delta.tool_calls.0")),
  "empty object": FRAGMENT_SKIPPED,
});

table(CASES, "index of a continuation fragment", "llamacpp", (v) => set(6, [...TOOL, "index"], v), {
  absent: SAME,
  null: SAME,
  zero: SAME,
  one: FRAGMENT_OPENS_A_CALL,
  "digit text": failsAtFragment(refused("choices.0.delta.tool_calls.0.index")),
  fraction: failsAtFragment(refused("choices.0.delta.tool_calls.0.index")),
  negative: failsAtFragment(refused("choices.0.delta.tool_calls.0.index")),
  true: failsAtFragment(refused("choices.0.delta.tool_calls.0.index")),
  object: failsAtFragment(refused("choices.0.delta.tool_calls.0.index")),
  "integer beyond 2^53": failsAtFragment(refused("choices.0.delta.tool_calls.0.index")),
});

table(CASES, "index of the opening fragment", "llamacpp", (v) => set(5, [...TOOL, "index"], v), {
  absent: SAME,
  null: SAME,
  one: OPENING_ON_ANOTHER_INDEX,
  "digit text": failsAtToolOpening(refused("choices.0.delta.tool_calls.0.index")),
});

table(
  CASES,
  "index of every fragment",
  "llamacpp",
  (v) => chain(...[5, 6, 7].map((at) => set(at, [...TOOL, "index"], v))),
  {
    absent: SAME,
    null: SAME,
    integer: SAME,
  },
);

table(CASES, "id of the opening fragment", "llamacpp", (v) => set(5, [...TOOL, "id"], v), {
  absent: GENERATED_ID,
  null: GENERATED_ID,
  "empty text": GENERATED_ID,
  integer: failsAtToolOpening(refused("choices.0.delta.tool_calls.0.id")),
  true: failsAtToolOpening(refused("choices.0.delta.tool_calls.0.id")),
  object: failsAtToolOpening(refused("choices.0.delta.tool_calls.0.id")),
});

table(CASES, "id of a continuation fragment", "llamacpp", (v) => set(6, [...TOOL, "id"], v), {
  null: SAME,
  "empty text": SAME,
  text: { result: { tool_calls: [call("x", "read_file", '{"path":"a.txt"}')] } },
  integer: failsAtFragment(refused("choices.0.delta.tool_calls.0.id")),
});

rows(CASES, "tool call id", "llamacpp", [
  ["the same id repeated", set(6, [...TOOL, "id"], LLAMA_ID), SAME],
  [
    "id only on a continuation",
    chain(set(5, [...TOOL, "id"], ABSENT), set(6, [...TOOL, "id"], "late_id")),
    { result: { tool_calls: [call("late_id", "read_file", '{"path":"a.txt"}')] } },
  ],
  [
    "a new id with a name on the same index",
    secondCall({ index: 0, id: "call_b", type: "function", function: { name: "list_dir", arguments: "{}" } }),
    {
      result: {
        tool_calls: [call(LLAMA_ID, "read_file", '{"path":"a.txt"}'), call("call_b", "list_dir", "{}")],
      },
      events: splice("llamacpp", 7, 0, ["tool", 1, "list_dir", "{}"]),
    },
  ],
  [
    "a new id without a name on the same index",
    secondCall({ index: 0, id: "call_b", function: { arguments: "{}" } }),
    {
      result: { tool_calls: [call("call_b", "read_file", '{"path":"a.txt"}{}')] },
      events: splice("llamacpp", 7, 0, ["tool", 0, "", "{}"]),
    },
  ],
  [
    "a name without id on a named index",
    secondCall({ index: 0, function: { name: "list_dir", arguments: "{}" } }),
    {
      result: { tool_calls: [call(LLAMA_ID, "read_filelist_dir", '{"path":"a.txt"}{}')] },
      events: splice("llamacpp", 7, 0, ["tool", 0, "list_dir", "{}"]),
    },
  ],
  [
    "second call on index 1",
    secondCall({ index: 1, id: "call_b", type: "function", function: { name: "list_dir", arguments: "{}" } }),
    {
      result: {
        tool_calls: [call(LLAMA_ID, "read_file", '{"path":"a.txt"}'), call("call_b", "list_dir", "{}")],
      },
      events: splice("llamacpp", 7, 0, ["tool", 1, "list_dir", "{}"]),
    },
  ],
]);

rows(CASES, "tool call id", "openai", [
  [
    "two complete calls in one delta without index",
    chain(
      set(
        2,
        [...DELTA, "tool_calls"],
        [
          { id: "c1", type: "function", function: { name: "a", arguments: "{}" } },
          { id: "c2", type: "function", function: { name: "b", arguments: '{"x":1}' } },
        ],
      ),
      remove(3),
      remove(3),
    ),
    {
      result: { tool_calls: [call("c1", "a", "{}"), call("c2", "b", '{"x":1}')] },
      events: [
        ["content", "Je regarde"],
        ["tool", 0, "a", "{}"],
        ["tool", 1, "b", '{"x":1}'],
      ],
    },
  ],
]);

table(CASES, "function of a continuation fragment", "llamacpp", (v) => set(6, FN, v), {
  absent: FRAGMENT_SKIPPED,
  null: FRAGMENT_SKIPPED,
  "empty text": failsAtFragment(refused("choices.0.delta.tool_calls.0.function")),
  text: failsAtFragment(refused("choices.0.delta.tool_calls.0.function")),
  integer: failsAtFragment(refused("choices.0.delta.tool_calls.0.function")),
  true: failsAtFragment(refused("choices.0.delta.tool_calls.0.function")),
  "empty array": failsAtFragment(refused("choices.0.delta.tool_calls.0.function")),
  "empty object": FRAGMENT_SKIPPED,
});

table(CASES, "name of the opening fragment", "llamacpp", (v) => set(5, [...FN, "name"], v), {
  absent: NAME_SKIPPED,
  null: NAME_SKIPPED,
  "empty text": NAME_SKIPPED,
  integer: failsAtToolOpening(refused("choices.0.delta.tool_calls.0.function.name")),
  true: failsAtToolOpening(refused("choices.0.delta.tool_calls.0.function.name")),
  "empty array": failsAtToolOpening(refused("choices.0.delta.tool_calls.0.function.name")),
  array: failsAtToolOpening(refused("choices.0.delta.tool_calls.0.function.name")),
  "empty object": failsAtToolOpening(refused("choices.0.delta.tool_calls.0.function.name")),
  object: failsAtToolOpening(refused("choices.0.delta.tool_calls.0.function.name")),
});

rows(CASES, "name", "llamacpp", [
  [
    "split across fragments",
    chain(set(5, [...FN, "name"], "read_"), set(6, [...FN, "name"], "file")),
    { events: splice("llamacpp", 4, 2, ["tool", 0, "read_", ""], ["tool", 0, "file", '{"path":']) },
  ],
  [
    "repeated on a continuation",
    set(6, [...FN, "name"], "read_file"),
    {
      result: { tool_calls: [call(LLAMA_ID, "read_fileread_file", '{"path":"a.txt"}')] },
      events: splice("llamacpp", 5, 1, ["tool", 0, "read_file", '{"path":']),
    },
  ],
]);

table(CASES, "arguments of a continuation fragment", "llamacpp", (v) => set(6, [...FN, "arguments"], v), {
  absent: FRAGMENT_SKIPPED,
  null: FRAGMENT_SKIPPED,
  "empty text": FRAGMENT_SKIPPED,
  text: {
    result: { tool_calls: [call(LLAMA_ID, "read_file", 'x"a.txt"}')] },
    events: splice("llamacpp", 5, 1, ["tool", 0, "", "x"]),
  },
  zero: failsAtFragment(refused("choices.0.delta.tool_calls.0.function.arguments")),
  integer: failsAtFragment(refused("choices.0.delta.tool_calls.0.function.arguments")),
  fraction: failsAtFragment(refused("choices.0.delta.tool_calls.0.function.arguments")),
  true: failsAtFragment(refused("choices.0.delta.tool_calls.0.function.arguments")),
  false: failsAtFragment(refused("choices.0.delta.tool_calls.0.function.arguments")),
  "empty array": failsAtFragment(refused("choices.0.delta.tool_calls.0.function.arguments")),
  array: failsAtFragment(refused("choices.0.delta.tool_calls.0.function.arguments")),
  "empty object": FRAGMENT_SKIPPED,
  // Changed: an arguments object is written as JSON.stringify writes it (compact, integer-like keys first).
  object: {
    result: { tool_calls: [call(LLAMA_ID, "read_file", '{"a":1}"a.txt"}')] },
    events: splice("llamacpp", 5, 1, ["tool", 0, "", '{"a":1}']),
  },
  // Changed: a bare NaN or Infinity makes the line no JSON; it is skipped with a trace, as a truncated line is.
  "NaN literal": FRAGMENT_SKIPPED,
  "own __proto__ key": {
    result: { tool_calls: [call(LLAMA_ID, "read_file", '{"__proto__":{"a":1}}"a.txt"}')] },
    events: splice("llamacpp", 5, 1, ["tool", 0, "", '{"__proto__":{"a":1}}']),
  },
});

rows(CASES, "arguments", "llamacpp", [
  [
    "an object with an integer-like key",
    chain(
      set(6, [...FN, "arguments"], raw('{"b": 1, "1": 2, "é": "ü"}')),
      set(7, [...FN, "arguments"], ABSENT),
    ),
    // Changed: an arguments object is written as JSON.stringify writes it (compact, integer-like keys first).
    {
      result: { tool_calls: [call(LLAMA_ID, "read_file", '{"1":2,"b":1,"é":"ü"}')] },
      events: splice("llamacpp", 5, 2, ["tool", 0, "", '{"1":2,"b":1,"é":"ü"}']),
    },
  ],
  [
    "a complete object in the opening fragment",
    chain(set(5, [...FN, "arguments"], { path: "a.txt" }), remove(6), remove(6)),
    // Changed: an arguments object is written as JSON.stringify writes it.
    {
      result: { tool_calls: [call(LLAMA_ID, "read_file", '{"path":"a.txt"}')] },
      events: splice("llamacpp", 4, 3, ["tool", 0, "read_file", '{"path":"a.txt"}']),
    },
  ],
  [
    "truncated text and no finish",
    (l) => l.slice(0, 7),
    {
      result: {
        tool_calls: [call(LLAMA_ID, "read_file", '{"path":')],
        usage: {},
        timings: tick(14),
        finish_reason: null,
      },
      events: splice("llamacpp", 6, 1),
    },
  ],
  [
    "truncated text and finish length",
    chain(remove(7), set(7, ["choices", 0, "finish_reason"], "length")),
    {
      result: { tool_calls: [call(LLAMA_ID, "read_file", '{"path":')], finish_reason: "length" },
      events: splice("llamacpp", 6, 1),
    },
  ],
  ["opening fragment without function", set(5, FN, ABSENT), NAME_SKIPPED],
  [
    "fragment with an index and a null id only",
    secondCall({ index: 2, id: null }),
    { result: { tool_calls: [call(LLAMA_ID, "read_file", '{"path":"a.txt"}'), call("call_1", "", "")] } },
  ],
]);

describeReplays("OpenAI-compatible stream chunks today: control and content", CASES);
