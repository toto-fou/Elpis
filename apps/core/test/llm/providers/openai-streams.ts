// SPDX-License-Identifier: MIT
/** apps/core/test/llm/providers/openai-streams.ts — recorded OpenAI-compatible streams (llama-server, vLLM, SGLang, OpenAI), their alterations and today's outcomes, replayed through the stream reader. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { ThinkTagSplitter } from "../../../src/loop/balises-flux";
import { nativeJsonSpelling } from "../../vecteurs-moteur";
import { jetons, lignesSse } from "../faux-vllm-sglang";
import { moteurFrais, urlLlama } from "../moteur-frais";
import type { Moteur } from "../moteur-frais";
import type { installerCrochetJournal } from "../../../src/journal";

type Dict = Record<string, unknown>;
type Base = "llamacpp" | "vllm" | "sglang" | "openai";

interface Failure {
  name: string;
  message: string;
  status?: number;
  body?: string;
}

interface Outcome {
  result: Dict;
  events: unknown[];
  error: Failure | null;
  slot: string | null;
}

/** Base outcome with `result` fields replaced; `events`, `error` and `slot` replace the base ones when given. */
interface Expectation {
  result?: Dict;
  events?: unknown[];
  error?: Failure;
  slot?: string;
}

type Alter = (lines: readonly string[]) => string[];

export interface Case {
  name: string;
  base: Base;
  alter: Alter;
  expect: Expectation;
}

/** A JSON text written as is into a line (NaN, Infinity, 1e400, own `__proto__` keys). */
class Raw {
  readonly text: string;

  constructor(text: string) {
    this.text = text;
  }
}

export const raw = (text: string): Raw => new Raw(text);

function encode(v: unknown): string {
  const marks: string[] = [];
  const json = JSON.stringify(v, (_k, x: unknown) => {
    if (!(x instanceof Raw)) return x;
    marks.push(x.text);
    return `\u0000${marks.length - 1}\u0000`;
  });
  return json.replace(/"\\u0000(\d+)\\u0000"/gu, (_m, i: string) => marks[Number(i)] ?? "");
}

export const data = (v: unknown): string => `data: ${encode(v)}`;

type Path = readonly (string | number)[];
export const ABSENT = Symbol("absent");

const isNode = (v: unknown): v is Record<string | number, unknown> => typeof v === "object" && v !== null;

/** Line `at` with the value at `path` replaced, or removed for `ABSENT`. */
export function set(at: number, path: Path, value: unknown): Alter {
  return (lines) =>
    lines.map((line, i) => {
      if (i !== at) return line;
      const chunk: unknown = JSON.parse(line.replace(/^data: /u, ""));
      let node: unknown = chunk;
      for (const k of path.slice(0, -1)) node = isNode(node) ? node[k] : undefined;
      const last = path[path.length - 1];
      if (!isNode(node) || last === undefined) throw new Error(`line ${at} has no ${path.join(".")}`);
      if (value === ABSENT) Reflect.deleteProperty(node, last);
      else node[last] = value;
      return data(chunk);
    });
}

export const insert =
  (at: number, ...added: string[]): Alter =>
  (lines) => [...lines.slice(0, at), ...added, ...lines.slice(at)];
export const replace =
  (at: number, line: string): Alter =>
  (lines) =>
    lines.map((l, i) => (i === at ? line : l));
export const remove =
  (at: number): Alter =>
  (lines) =>
    lines.filter((_, i) => i !== at);
export const chain =
  (...alters: Alter[]): Alter =>
  (lines) =>
    alters.reduce<string[]>((acc, a) => a(acc), [...lines]);
/** `path` replaced on every chunk line (a field each chunk repeats). */
export const onEveryChunk =
  (path: Path, value: unknown): Alter =>
  (lines) =>
    lines.map((l, i) => (l.startsWith("data: {") ? (set(i, path, value)(lines)[i] ?? l) : l));

/** Value forms of one field, written into a line as JSON. */
const FORMS: Readonly<Record<string, unknown>> = {
  absent: ABSENT,
  null: null,
  "empty text": "",
  text: "x",
  "digit text": "12",
  zero: 0,
  one: 1,
  integer: 5,
  fraction: 1.5,
  negative: -1,
  true: true,
  false: false,
  "empty array": [],
  array: [1, "a"],
  "empty object": {},
  object: { a: 1 },
  "NaN literal": raw("NaN"),
  "Infinity literal": raw("Infinity"),
  "number beyond float range": raw("1e400"),
  "integer beyond 2^53": raw("9007199254740993"),
  "own __proto__ key": raw('{"__proto__": {"a": 1}}'),
};

export const HEAD = {
  created: 1760880000,
  id: "chatcmpl-Lc4f2eVq9Hn0tX7b",
  model: "qwen3-8b-q4_k_m.gguf",
  system_fingerprint: "b6730-6d4e9f1a",
  object: "chat.completion.chunk",
};

/** llama-server `timings` (per token when asked), `predicted_n` tokens generated so far. */
export function tick(n: number): Dict {
  return {
    cache_n: 32,
    prompt_n: 16,
    prompt_ms: 24.5,
    prompt_per_token_ms: 1.53125,
    prompt_per_second: 653.06,
    predicted_n: n,
    predicted_ms: n * 14.7,
    predicted_per_token_ms: 14.7,
    predicted_per_second: 68.03,
  };
}

export const llamaChoice = (delta: Dict, finish: string | null = null): Dict => ({
  choices: [{ finish_reason: finish, index: 0, delta }],
});

export const LLAMA_ID = "Hq3kD9xZ2vW8mN1pR4tY6uB0cE5fG7jL";

/** llama-server, timings per token and prompt progress: 0 role, 1 progress, 2-3 reasoning, 4 content, 5-7 tool call, 8 finish, 9 usage and timings, 10 done. */
const LLAMACPP: readonly string[] = [
  data({ ...llamaChoice({ role: "assistant", content: null }), ...HEAD }),
  data({
    ...llamaChoice({}),
    ...HEAD,
    prompt_progress: { total: 48, cache: 32, processed: 48, time_ms: 6.25 },
  }),
  data({ ...llamaChoice({ reasoning_content: "Je lis" }), ...HEAD, timings: tick(2) }),
  data({ ...llamaChoice({ reasoning_content: " le fichier." }), ...HEAD, timings: tick(5) }),
  data({ ...llamaChoice({ content: "Je regarde" }), ...HEAD, timings: tick(7) }),
  data({
    ...llamaChoice({
      tool_calls: [
        { index: 0, id: LLAMA_ID, type: "function", function: { name: "read_file", arguments: "" } },
      ],
    }),
    ...HEAD,
    timings: tick(10),
  }),
  data({
    ...llamaChoice({ tool_calls: [{ index: 0, function: { arguments: '{"path":' } }] }),
    ...HEAD,
    timings: tick(14),
  }),
  data({
    ...llamaChoice({ tool_calls: [{ index: 0, function: { arguments: '"a.txt"}' } }] }),
    ...HEAD,
    timings: tick(19),
  }),
  data({ ...llamaChoice({}, "tool_calls"), ...HEAD, timings: tick(21) }),
  data({
    choices: [],
    ...HEAD,
    usage: { completion_tokens: 21, prompt_tokens: 48, total_tokens: 69 },
    timings: tick(21),
  }),
  "data: [DONE]",
];

export const OPENAI_HEAD = {
  id: "chatcmpl-CxQ7bN2kLm4Rt8Wz",
  object: "chat.completion.chunk",
  created: 1760880000,
  model: "gpt-4.1-mini-2025-04-14",
  service_tier: "default",
  system_fingerprint: "fp_6f2eabb9a5",
};

const openaiChoice = (delta: Dict, finish: string | null = null): Dict => ({
  ...OPENAI_HEAD,
  choices: [{ index: 0, delta, logprobs: null, finish_reason: finish }],
  usage: null,
  obfuscation: "Zq4",
});

/** OpenAI API, usage asked: 0 role, 1 content, 2-4 tool call, 5 finish, 6 usage, 7 done. */
const OPENAI: readonly string[] = [
  data(openaiChoice({ role: "assistant", content: "", refusal: null })),
  data(openaiChoice({ content: "Je regarde" })),
  data(
    openaiChoice({
      tool_calls: [
        { index: 0, id: "call_Q2m9TfXa", type: "function", function: { name: "read_file", arguments: "" } },
      ],
    }),
  ),
  data(openaiChoice({ tool_calls: [{ index: 0, function: { arguments: '{"path":' } }] })),
  data(openaiChoice({ tool_calls: [{ index: 0, function: { arguments: '"a.txt"}' } }] })),
  data(openaiChoice({}, "tool_calls")),
  data({
    ...OPENAI_HEAD,
    choices: [],
    usage: {
      prompt_tokens: 48,
      completion_tokens: 21,
      total_tokens: 69,
      prompt_tokens_details: { cached_tokens: 32, audio_tokens: 0 },
      completion_tokens_details: {
        reasoning_tokens: 0,
        audio_tokens: 0,
        accepted_prediction_tokens: 0,
        rejected_prediction_tokens: 0,
      },
    },
    obfuscation: "p0",
  }),
  "data: [DONE]",
];

const SCENARIO = {
  raisonnement: "Je lis le fichier.",
  contenu: "Je regarde",
  appels: [{ nom: "read_file", args: { path: "a.txt" } }],
};

/** vLLM 0.31 and SGLang 0.5.21 lines: 0 role, 1-8 reasoning, 9-12 content, 13-15 tool call, 16 finish, 17 usage, 18 done. */
const BASES: Readonly<Record<Base, readonly string[]>> = {
  llamacpp: LLAMACPP,
  vllm: lignesSse("vllm", SCENARIO),
  sglang: lignesSse("sglang", SCENARIO),
  openai: OPENAI,
};

export const call = (id: unknown, name: string, args: string): Dict => ({
  id,
  type: "function",
  function: { name, arguments: args },
});

export const OPENAI_USAGE = {
  prompt_tokens: 48,
  completion_tokens: 21,
  total_tokens: 69,
  prompt_tokens_details: { cached_tokens: 32, audio_tokens: 0 },
  completion_tokens_details: {
    reasoning_tokens: 0,
    audio_tokens: 0,
    accepted_prediction_tokens: 0,
    rejected_prediction_tokens: 0,
  },
};
export const SGLANG_USAGE = {
  prompt_tokens: 42,
  total_tokens: 68,
  completion_tokens: 26,
  prompt_tokens_details: null,
  reasoning_tokens: 8,
};
export const VLLM_USAGE = {
  prompt_tokens: 42,
  total_tokens: 68,
  completion_tokens: 26,
  completion_tokens_details: { reasoning_tokens: 8 },
};
export const LLAMA_USAGE = { completion_tokens: 21, prompt_tokens: 48, total_tokens: 69 };
const OPENAI_DETAILS = { cached_tokens: 32, audio_tokens: 0 };

/** Display events of the vLLM and SGLang streams, the same for both. */
const QWEN_EVENTS: unknown[] = [
  ...jetons(SCENARIO.raisonnement).map((t) => ["thinking", t]),
  ...jetons(SCENARIO.contenu).map((t) => ["content", t]),
  ["tool", 0, "read_file", ""],
  ["tool", 0, "", '{"path":"a.t'],
  ["tool", 0, "", 'xt"}'],
];

/** Timings Elpis measures with the fixed clock: generation only, or with the prefill when the report names the cache. */
export const measured = (predicted: number, prompt?: number, cache?: number): Dict =>
  prompt === undefined
    ? { predicted_n: predicted, predicted_ms: 0, source: "elpis" }
    : {
        prompt_n: prompt,
        prompt_ms: 1000,
        predicted_n: predicted,
        predicted_ms: 0,
        cache_n: cache,
        source: "elpis",
      };

/** Today's outcome of each unchanged stream. */
const BASE_OUTCOMES: Readonly<Record<Base, { result: Dict; events: unknown[] }>> = {
  llamacpp: {
    result: {
      content: "Je regarde",
      thinking: "Je lis le fichier.",
      tool_calls: [call(LLAMA_ID, "read_file", '{"path":"a.txt"}')],
      usage: { ...LLAMA_USAGE, cache_read_input_tokens: 32 },
      timings: tick(21),
      finish_reason: "tool_calls",
      in_think: false,
      pre_emitted: true,
      rerouted: 0,
      completion_id: "chatcmpl-Lc4f2eVq9Hn0tX7b",
      progress: { total: 48, cache: 32, processed: 48, time_ms: 6.25 },
    },
    events: [
      ["progress", { total: 48, cache: 32, processed: 48, time_ms: 6.25 }],
      ["thinking", "Je lis"],
      ["thinking", " le fichier."],
      ["content", "Je regarde"],
      ["tool", 0, "read_file", ""],
      ["tool", 0, "", '{"path":'],
      ["tool", 0, "", '"a.txt"}'],
    ],
  },
  vllm: {
    result: {
      content: "Je regarde",
      thinking: "Je lis le fichier.",
      tool_calls: [call("chatcmpl-tool-0a7c", "read_file", '{"path":"a.txt"}')],
      usage: VLLM_USAGE,
      timings: measured(26),
      finish_reason: "tool_calls",
      in_think: false,
      pre_emitted: true,
      rerouted: 0,
      completion_id: "chatcmpl-9f2c4e7a1b3d4c5e8f6a7b8c9d0e1f2a",
      progress: {},
    },
    events: QWEN_EVENTS,
  },
  sglang: {
    result: {
      content: "Je regarde",
      thinking: "Je lis le fichier.",
      tool_calls: [call("call_0e41", "read_file", '{"path":"a.txt"}')],
      usage: SGLANG_USAGE,
      timings: measured(26),
      finish_reason: "tool_calls",
      in_think: false,
      pre_emitted: true,
      rerouted: 0,
      completion_id: "chatcmpl-9f2c4e7a1b3d4c5e8f6a7b8c9d0e1f2a",
      progress: {},
    },
    events: QWEN_EVENTS,
  },
  openai: {
    result: {
      content: "Je regarde",
      thinking: "",
      tool_calls: [call("call_Q2m9TfXa", "read_file", '{"path":"a.txt"}')],
      usage: { ...OPENAI_USAGE, cache_read_input_tokens: 32 },
      timings: {},
      finish_reason: "tool_calls",
      in_think: false,
      pre_emitted: false,
      rerouted: 0,
      completion_id: "chatcmpl-CxQ7bN2kLm4Rt8Wz",
      progress: {},
    },
    events: [
      ["content", "Je regarde"],
      ["tool", 0, "read_file", ""],
      ["tool", 0, "", '{"path":'],
      ["tool", 0, "", '"a.txt"}'],
    ],
  },
};

/** The base events of `base` with `count` events from `at` replaced by `added`. */
export function splice(base: Base, at: number, count: number, ...added: unknown[]): unknown[] {
  const events = [...BASE_OUTCOMES[base].events];
  events.splice(at, count, ...added);
  return events;
}

/** A provider error event, with the status, text and body the taxonomy reads. */
export const streamFailure = (status: number, text: string, body: string): Failure => ({
  name: "ProviderError",
  message: `erreur du fournisseur en cours de flux (${status}) : ${text}`,
  status,
  body,
});

/** `key` set on a copy of `o`, or removed for `ABSENT`. */
function withKey(o: Dict, key: string, value: unknown): Dict {
  const copy = { ...o };
  if (value === ABSENT) Reflect.deleteProperty(copy, key);
  else copy[key] = value;
  return copy;
}

/** The llama-server report forwarded with this `prompt_tokens`, the cache taken from `timings.cache_n`. */
export const promptTokens = (value: unknown): Expectation => ({
  result: { usage: { ...withKey(LLAMA_USAGE, "prompt_tokens", value), cache_read_input_tokens: 32 } },
});
/** The OpenAI report forwarded with this `cached_tokens`, and the cache read from it, if any. */
export const cachedTokens = (value: unknown, cache?: number): Expectation => ({
  result: {
    usage: {
      ...OPENAI_USAGE,
      prompt_tokens_details: withKey(OPENAI_DETAILS, "cached_tokens", value),
      ...(cache === undefined ? {} : { cache_read_input_tokens: cache }),
    },
  },
});
/** The llama-server timings forwarded with this `cache_n`, and the cache read from it, if any. */
export const cacheN = (value: unknown, cache?: number): Expectation => ({
  result: {
    usage: cache === undefined ? LLAMA_USAGE : { ...LLAMA_USAGE, cache_read_input_tokens: cache },
    timings: withKey(tick(21), "cache_n", value),
  },
});
/** A prompt progress read and shown as sent. */
export const progressRead = (progress: Dict): Expectation => ({
  result: { progress },
  events: splice("llamacpp", 0, 1, ["progress", progress]),
});

/** A chunk refused as malformed, at the path it names. */
export const refused = (path: string): Failure => ({
  name: "ProviderEventError",
  message: `OpenAI-compatible stream chunk is malformed at ${path}`,
});

/** The llama-server stream failing before the content is read (a line inserted before the content chunk, or the content chunk refused), on the tool call opening, on its first fragment, on the finish chunk, on its first chunk; a refused chunk adds nothing. */
export const failsBeforeContent = (error: Failure): Expectation => ({
  result: { content: "", tool_calls: [], usage: {}, timings: tick(5), finish_reason: null },
  events: splice("llamacpp", 3, 4),
  error,
});
export const failsAtToolOpening = (error: Failure): Expectation => ({
  result: { tool_calls: [], usage: {}, timings: tick(7), finish_reason: null },
  events: splice("llamacpp", 4, 3),
  error,
});
export const failsAtFragment = (error: Failure): Expectation => ({
  result: {
    tool_calls: [call(LLAMA_ID, "read_file", "")],
    usage: {},
    timings: tick(10),
    finish_reason: null,
  },
  events: splice("llamacpp", 5, 2),
  error,
});
export const failsAtFinish = (error: Failure): Expectation => ({
  result: { usage: {}, timings: tick(19), finish_reason: null },
  error,
});
export const failsAtFirstChunk = (error: Failure): Expectation => ({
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
  error,
});
export const CONTEXT_EXCEEDED: Failure = streamFailure(
  400,
  "the request exceeds the available context size",
  '{"error": {"code": 400, "message": "the request exceeds the available context size", "type": "exceed_context_size_error"}}',
);
/** The content chunk adds nothing; the rest of the stream reads as recorded. */
export const CONTENT_SKIPPED: Expectation = { result: { content: "" }, events: splice("llamacpp", 3, 1) };
export const FIRST_REASONING_SKIPPED: Expectation = {
  result: { thinking: " le fichier." },
  events: splice("llamacpp", 1, 1),
};
export const VLLM_FIRST_REASONING_SKIPPED: Expectation = {
  result: { thinking: " lis le fichier." },
  events: splice("vllm", 0, 1),
};
export const PROGRESS_SKIPPED: Expectation = { result: { progress: {} }, events: splice("llamacpp", 0, 1) };
/** The opening fragment adds nothing: the continuations open a call without id or name. */
export const OPENING_SKIPPED: Expectation = {
  result: { tool_calls: [call("call_0", "", '{"path":"a.txt"}')] },
  events: splice("llamacpp", 4, 1),
};
/** The call opens without a name. */
export const NAME_SKIPPED: Expectation = {
  result: { tool_calls: [call(LLAMA_ID, "", '{"path":"a.txt"}')] },
  events: splice("llamacpp", 4, 1),
};
export const GENERATED_ID: Expectation = {
  result: { tool_calls: [call("call_0", "read_file", '{"path":"a.txt"}')] },
};
/** The first argument fragment adds nothing. */
export const FRAGMENT_SKIPPED: Expectation = {
  result: { tool_calls: [call(LLAMA_ID, "read_file", '"a.txt"}')] },
  events: splice("llamacpp", 5, 1),
};
/** The first argument fragment opens a second, nameless call. */
export const FRAGMENT_OPENS_A_CALL: Expectation = {
  result: { tool_calls: [call(LLAMA_ID, "read_file", '"a.txt"}'), call("call_1", "", '{"path":')] },
  events: splice("llamacpp", 5, 1, ["tool", 1, "", '{"path":']),
};
/** The continuations open a second, nameless call. */
export const OPENING_ON_ANOTHER_INDEX: Expectation = {
  result: { tool_calls: [call(LLAMA_ID, "read_file", ""), call("call_1", "", '{"path":"a.txt"}')] },
  events: splice("llamacpp", 5, 2, ["tool", 1, "", '{"path":'], ["tool", 1, "", '"a.txt"}']),
};
export const NO_FINISH: Expectation = { result: { finish_reason: null } };
export const NO_USAGE: Expectation = { result: { usage: {} } };
export const NO_COMPLETION_ID: Expectation = { result: { completion_id: null } };

export const SAME: Expectation = {};

/** One field of one base line, each form of `outcomes` written into it. */
export function table(
  cases: Case[],
  group: string,
  base: Base,
  alter: (value: unknown) => Alter,
  outcomes: Readonly<Record<string, Expectation>>,
): void {
  for (const [form, expectation] of Object.entries(outcomes)) {
    if (!Object.hasOwn(FORMS, form)) throw new Error(`unknown form ${form}`);
    cases.push({ name: `${group}: ${form}`, base, alter: alter(FORMS[form]), expect: expectation });
  }
}

/** Rows of one base written one by one: name, alteration, outcome. */
export function rows(
  cases: Case[],
  group: string,
  base: Base,
  entries: readonly (readonly [string, Alter, Expectation])[],
): void {
  for (const [name, alter, expectation] of entries)
    cases.push({ name: `${group}: ${name}`, base, alter, expect: expectation });
}

export const DELTA = ["choices", 0, "delta"];
export const CONTENT = [...DELTA, "content"];
export const TOOL = [...DELTA, "tool_calls", 0];
export const FN = [...TOOL, "function"];
export const USAGE_AT = 9;
export const VLLM_USAGE_AT = 17;
export const ERROR_OBJECT = {
  code: 400,
  message: "the request exceeds the available context size",
  type: "exceed_context_size_error",
};
export const llamaChunk = (delta: Dict): string => data({ ...llamaChoice(delta), ...HEAD });
export const secondCall = (fragment: Dict): Alter => insert(8, llamaChunk({ tool_calls: [fragment] }));
export const atLine4 =
  (f: (l: string) => string): Alter =>
  (l) =>
    l.map((x, i) => (i === 4 ? f(x) : x));

/** Replays each case through the reader with the splitter the loop uses; `performance.now()` is fixed so measured timings are literals. */
export function describeReplays(title: string, cases: readonly Case[]): void {
  let m: Moteur;
  let installHook: typeof installerCrochetJournal;
  const level = process.env["APP_LOG_LEVEL"];

  beforeAll(async () => {
    process.env["APP_LOG_LEVEL"] = "INFO";
    m = await moteurFrais(urlLlama("http://127.0.0.1:1"));
    installHook = (await import("../../../src/journal")).installerCrochetJournal;
  });

  afterAll(async () => {
    if (level === undefined) Reflect.deleteProperty(process.env, "APP_LOG_LEVEL");
    else process.env["APP_LOG_LEVEL"] = level;
    await m.fermer();
  });

  function failureOf(e: unknown): Failure {
    if (!(e instanceof Error)) throw new Error(`not an Error: ${String(e)}`);
    if (!(e instanceof m.client.HTTPStatusError)) return { name: e.name, message: e.message };
    return { name: e.name, message: e.message, status: e.response.statusCode, body: e.response.text };
  }

  const engineOf = (base: Base): InstanceType<Moteur["moteurs"]["EngineRef"]> | null =>
    base === "llamacpp"
      ? null
      : new m.moteurs.EngineRef({ key: `conn:${base}`, baseRoot: "http://127.0.0.1:1", providerType: base });

  async function replay(base: Base, lines: readonly string[]): Promise<Outcome> {
    const events: unknown[] = [];
    const logs: string[] = [];
    const sink = new m.llamacpp.SseStreamResult();
    sink.debutMs = 1000;
    let error: Failure | null = null;
    const now = vi.spyOn(performance, "now").mockReturnValue(2000);
    installHook((_level, message) => void logs.push(message));
    try {
      await m.moteurs.useEngine(engineOf(base), () =>
        m.llamacpp.consumeLlamaSse(
          {
            async *aiterLines() {
              yield* lines;
            },
            aclose: () => Promise.resolve(),
          },
          {
            tagSplitter: new ThinkTagSplitter(),
            reqId: "r1",
            userId: "u",
            onThinkingToken: (t) => void events.push(["thinking", t]),
            onContentToken: (t) => void events.push(["content", t]),
            onToolCallDelta: (i, n, a) => void events.push(["tool", i, n, a]),
            onPromptProgress: (p) => void events.push(["progress", p]),
            sink,
          },
        ),
      );
    } catch (e) {
      error = failureOf(e);
    } finally {
      installHook(null);
      now.mockRestore();
    }
    const slot = logs.map((l) => /SLOT=(.*) assigné/u.exec(l)?.[1]).find((s) => s !== undefined) ?? null;
    return {
      result: {
        content: sink.content(),
        thinking: sink.thinking(),
        tool_calls: sink.builtToolCalls(),
        usage: sink.usage,
        timings: sink.timings,
        finish_reason: sink.finishReason,
        in_think: sink.inThink,
        pre_emitted: sink.streamPreEmittedThinking,
        rerouted: sink.reroutedThinkChars,
        completion_id: sink.completionId,
        progress: sink.promptProgress,
      },
      events,
      error,
      slot,
    };
  }

  describe(title, () => {
    for (const c of cases)
      it(c.name, async () => {
        const base = BASE_OUTCOMES[c.base];
        const got = await replay(c.base, c.alter(BASES[c.base]));
        expect(got.result).toEqual({ ...base.result, ...c.expect.result });
        expect(got.events).toEqual(c.expect.events ?? base.events);
        expect(nativeJsonSpelling(got.error)).toEqual(nativeJsonSpelling(c.expect.error ?? null));
        expect(got.slot).toEqual(c.expect.slot ?? null);
      });
  });
}
