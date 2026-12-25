// SPDX-License-Identifier: MIT
/** apps/core/src/llm/usage.ts — token counts a provider reported for one request, in the shape the loop, the chat store and the usage reports read; and the readers of an engine's usage report, timings and prompt progress as the loop reads them. */
import { warnThrottled } from "@elpis/common";
import { z } from "zod";

import { journal } from "../journal";
import { lenient } from "./providers/schema-parts";

/** Keys keep the names the loop reads and stores (OpenAI spelling); every count is a safe integer ≥ 0. */
export interface Usage {
  /** Input, cache read and cache written included. */
  readonly prompt_tokens: number;
  /** Output, reasoning included. */
  readonly completion_tokens: number;
  readonly total_tokens: number;
  /** Cache read and written, both included in `prompt_tokens`; 0 when the provider reported none. */
  readonly cache_read_input_tokens: number;
  readonly cache_creation_input_tokens: number;
}

const log = journal("llm_usage");

const BAD = Symbol("not a count");

/** A safe integer ≥ 0; absent or `null` is "not reported"; anything else is refused, with one throttled warning naming the field and never the value. */
function lenientCount(field: string, accept: (v: number) => boolean = Number.isSafeInteger) {
  return z
    .unknown()
    .transform((v): number | undefined | typeof BAD => {
      if (v === undefined || v === null) return undefined;
      if (typeof v === "number" && accept(v) && v >= 0) return v;
      warnThrottled(`[llm] ${field} that is not a count ignored`, new Error(`${field} is not a count`), log);
      return BAD;
    })
    .optional();
}

const count = (field: string) => lenientCount(field);
const duration = (field: string) => lenientCount(field, Number.isFinite);

/** An object of counts read through `schema`; absent or `null` is absent, anything else is absent too, with one throttled warning naming the field. */
const nested = <S extends z.ZodType>(schema: S, field: string) =>
  lenient(schema, `[llm] ${field} that is not an object ignored`, log);

const reasoningCounts = z.object({
  reasoning_tokens: count("reasoning_tokens"),
  thinking_tokens: count("thinking_tokens"),
});

/** The keys of an engine's usage report the loop reads (OpenAI spelling, vLLM, SGLang, llama-server, the Anthropic keys the reader normalizes). */
const usageReportSchema = z.object({
  prompt_tokens: count("prompt_tokens"),
  completion_tokens: count("completion_tokens"),
  input_tokens: count("input_tokens"),
  output_tokens: count("output_tokens"),
  tool_input_tokens: count("tool_input_tokens"),
  cache_read_input_tokens: count("cache_read_input_tokens"),
  cache_creation_input_tokens: count("cache_creation_input_tokens"),
  prompt_tokens_details: nested(z.object({ cached_tokens: count("cached_tokens") }), "prompt_tokens_details"),
  completion_tokens_details: nested(reasoningCounts, "completion_tokens_details"),
  output_tokens_details: nested(reasoningCounts, "output_tokens_details"),
  reasoning_tokens: count("reasoning_tokens"),
  thinking_tokens: count("thinking_tokens"),
});

/** The figures of one usage report; a figure the engine did not report, or reported as something else than a count, is 0 (`reasoning`: `null`). */
export interface ReportedUsage {
  readonly prompt: number;
  readonly completion: number;
  readonly cacheRead: number;
  readonly cacheCreation: number;
  /** `input_tokens` and `output_tokens`, the Anthropic spelling the usage record falls back on when `prompt_tokens` / `completion_tokens` are 0. */
  readonly input: number;
  readonly output: number;
  /** `tool_input_tokens`, the part of the input the tools produced. */
  readonly toolInput: number;
  /** `prompt_tokens_details.cached_tokens`, the cached part of the input as vLLM, SGLang and OpenAI name it. */
  readonly cachedTokens: number;
  /** Reasoning tokens the engine declared (the details of the output first, then the flat keys); a declared 0 is an answer. */
  readonly reasoning: number | null;
  /** The report names the cached part of the input, even as 0: `cache_read_input_tokens` or the details object. */
  readonly cacheReported: boolean;
  /** `prompt_tokens` or `completion_tokens` was present and not a count: no verdict can be drawn from the report. */
  readonly unreadable: boolean;
  /** The report carries `prompt_tokens` / `completion_tokens`, even as 0 (absent is not 0 where a figure is stored). */
  readonly promptReported: boolean;
  readonly completionReported: boolean;
  /** The key is there but holds no count (`null` or not a number): a stored figure is then unknown, not 0. */
  readonly promptUnknown: boolean;
  readonly completionUnknown: boolean;
}

const NO_USAGE: ReportedUsage = {
  prompt: 0,
  completion: 0,
  cacheRead: 0,
  cacheCreation: 0,
  input: 0,
  output: 0,
  toolInput: 0,
  cachedTokens: 0,
  reasoning: null,
  cacheReported: false,
  unreadable: false,
  promptReported: false,
  completionReported: false,
  promptUnknown: false,
  completionUnknown: false,
};

const figure = (v: number | undefined | typeof BAD): number => (typeof v === "number" ? v : 0);

function declaredReasoning(sources: readonly (z.infer<typeof reasoningCounts> | undefined)[]): number | null {
  for (const s of sources)
    for (const v of [s?.reasoning_tokens, s?.thinking_tokens]) if (typeof v === "number") return v;
  return null;
}

/** The usage report of an engine reply, read once; a report that is not an object counts as none (one throttled warning). */
export function readReportedUsage(report: unknown): ReportedUsage {
  if (report === undefined || report === null) return NO_USAGE;
  const parsed =
    typeof report === "object" && !Array.isArray(report) ? usageReportSchema.parse(report) : null;
  if (parsed === null) {
    warnThrottled(
      "[llm] usage report that is not an object ignored",
      new Error("usage is not an object"),
      log,
    );
    return NO_USAGE;
  }
  return {
    prompt: figure(parsed.prompt_tokens),
    completion: figure(parsed.completion_tokens),
    cacheRead: figure(parsed.cache_read_input_tokens),
    cacheCreation: figure(parsed.cache_creation_input_tokens),
    input: figure(parsed.input_tokens),
    output: figure(parsed.output_tokens),
    toolInput: figure(parsed.tool_input_tokens),
    cachedTokens: figure(parsed.prompt_tokens_details?.cached_tokens),
    reasoning: declaredReasoning([
      parsed.completion_tokens_details,
      parsed.output_tokens_details,
      { reasoning_tokens: parsed.reasoning_tokens, thinking_tokens: parsed.thinking_tokens },
    ]),
    cacheReported:
      Object.hasOwn(report, "cache_read_input_tokens") || parsed.prompt_tokens_details !== undefined,
    unreadable: parsed.prompt_tokens === BAD || parsed.completion_tokens === BAD,
    promptReported: typeof parsed.prompt_tokens === "number",
    completionReported: typeof parsed.completion_tokens === "number",
    promptUnknown: Object.hasOwn(report, "prompt_tokens") && typeof parsed.prompt_tokens !== "number",
    completionUnknown:
      Object.hasOwn(report, "completion_tokens") && typeof parsed.completion_tokens !== "number",
  };
}

/** The engine reported the part of the input served by the cache, even as 0: the Anthropic key, `prompt_tokens_details` (vLLM, SGLang, OpenAI) or `timings.cache_n` (llama.cpp). */
export function cacheReported(usage: ReportedUsage, timings: ReportedTimings): boolean {
  return usage.cacheReported || timings.cacheNReported;
}

/** Input of one call and its cached part, for the log line of the call; "?" when the engine reported no cache. */
export function cacheTrace(usage: unknown, timings: unknown): string {
  const [u, t] = [readReportedUsage(usage), readReportedTimings(timings)];
  const read = cacheReported(u, t) ? u.cacheRead || u.cachedTokens || (t.cacheN ?? 0) : "?";
  return `prompt=${u.prompt} cache_read=${read} cache_write=${u.cacheCreation}`;
}

/** The llama-server timings the loop reads; a field left out, `null` or not a number is `undefined`. */
export interface ReportedTimings {
  readonly promptN: number | undefined;
  readonly predictedN: number | undefined;
  readonly cacheN: number | undefined;
  /** `cache_n` is in the timings, even as `null`. */
  readonly cacheNReported: boolean;
  readonly promptMs: number | undefined;
  readonly predictedMs: number | undefined;
  readonly promptPerTokenMs: number | undefined;
  readonly predictedPerTokenMs: number | undefined;
}

const timingsSchema = z.object({
  prompt_n: count("prompt_n"),
  predicted_n: count("predicted_n"),
  cache_n: count("cache_n"),
  prompt_ms: duration("prompt_ms"),
  predicted_ms: duration("predicted_ms"),
  prompt_per_token_ms: duration("prompt_per_token_ms"),
  predicted_per_token_ms: duration("predicted_per_token_ms"),
});

const known = (v: number | undefined | typeof BAD): number | undefined =>
  typeof v === "number" ? v : undefined;

const NO_TIMINGS: ReportedTimings = {
  promptN: undefined,
  predictedN: undefined,
  cacheN: undefined,
  cacheNReported: false,
  promptMs: undefined,
  predictedMs: undefined,
  promptPerTokenMs: undefined,
  predictedPerTokenMs: undefined,
};

/** The `timings` of an engine reply, read once; anything but an object counts as none. */
export function readReportedTimings(timings: unknown): ReportedTimings {
  if (typeof timings !== "object" || timings === null || Array.isArray(timings)) return NO_TIMINGS;
  const t = timingsSchema.parse(timings);
  return {
    promptN: known(t.prompt_n),
    predictedN: known(t.predicted_n),
    cacheN: known(t.cache_n),
    cacheNReported: Object.hasOwn(timings, "cache_n"),
    promptMs: known(t.prompt_ms),
    predictedMs: known(t.predicted_ms),
    promptPerTokenMs: known(t.prompt_per_token_ms),
    predictedPerTokenMs: known(t.predicted_per_token_ms),
  };
}

/** Output of a request so far and its decode time in ms; `measured`: the time is Elpis's, the count still the engine's. */
export interface DecodeProgress {
  readonly tokens: number;
  readonly ms: number;
  readonly source: "engine" | "measured";
}

/** What a chunk or a reply reports of the decode: its timings (llama.cpp, or measured by Elpis when marked `source: "elpis"`), else its running output count over `measuredMs`; `null` when it reports neither. */
export function readDecodeProgress(
  timings: unknown,
  usage: unknown,
  measuredMs: number | null,
): DecodeProgress | null {
  const t = readReportedTimings(timings);
  if (t.predictedN !== undefined && t.predictedN > 0 && t.predictedMs !== undefined && t.predictedMs > 0) {
    const elpis = (timings as Record<string, unknown>)["source"] === "elpis";
    return { tokens: t.predictedN, ms: t.predictedMs, source: elpis ? "measured" : "engine" };
  }
  if (measuredMs === null || !(measuredMs > 0) || usage === undefined || usage === null) return null;
  const u = readReportedUsage(usage);
  return u.completion > 0 ? { tokens: u.completion, ms: measuredMs, source: "measured" } : null;
}

const progressSchema = z.object({
  total: count("total"),
  processed: count("processed"),
  cache: count("cache"),
  time_ms: duration("time_ms"),
});

/** How far llama-server got with the prompt: input tokens in total, processed and served by its cache, and the time spent in ms; 0 for what it did not report. */
interface PromptProgress {
  readonly total: number;
  readonly processed: number;
  readonly cache: number;
  readonly timeMs: number;
}

/** The `prompt_progress` of a stream chunk. */
export function readPromptProgress(progress: unknown): PromptProgress {
  if (typeof progress !== "object" || progress === null || Array.isArray(progress))
    return { total: 0, processed: 0, cache: 0, timeMs: 0 };
  const p = progressSchema.parse(progress);
  return {
    total: figure(p.total),
    processed: figure(p.processed),
    cache: figure(p.cache),
    timeMs: figure(p.time_ms),
  };
}
