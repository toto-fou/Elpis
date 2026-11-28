// SPDX-License-Identifier: MIT
/** apps/core/src/llm/providers/openai-chunk-schema.ts — OpenAI-compatible stream chunks (llama-server, vLLM, SGLang, OpenAI, any connector's server): the fields the reader uses, parsed once per decoded line; usage, timings, prompt progress and error events read on their own. */
import { estDict, warnThrottled, integerFromText } from "@elpis/common";
import { z } from "zod";

import { journal } from "../../journal";
import { CHAMPS_REFLEXION } from "../profils";
import { ProviderEventError } from "../reprises";
import type { Usage } from "../usage";
import { issuePath, nullishCount, nullishText } from "./schema-parts";

const log = journal("llama_payload");

type Fields = Readonly<Record<string, unknown>>;

/** The values the stream has always read as "not set": absent, null, false, 0, "", [] and {}. */
function isUnset(v: unknown): boolean {
  if (v === undefined || v === null || v === false || v === 0 || v === "") return true;
  if (Array.isArray(v)) return v.length === 0;
  return estDict(v) && Object.keys(v).length === 0;
}

const isCount = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

/** Read for a log line only: anything but an integer is as if absent. */
const loggedInteger = z
  .unknown()
  .transform((v) => (typeof v === "number" && Number.isSafeInteger(v) ? v : undefined))
  .optional();

const toolCallFragmentSchema = z.object({
  /** Absent or `null`: slot 0, for servers that send each call whole. */
  index: z.int().nonnegative().nullish(),
  id: nullishText,
  function: z
    .object({
      name: nullishText,
      /** Text, or the object some servers send whole, kept as decoded so that its text keeps the sent key order. */
      arguments: z.union([z.string(), z.custom<Fields>(estDict)]).nullish(),
    })
    .nullish(),
});
export type ToolCallFragment = z.infer<typeof toolCallFragmentSchema>;

const wholeToolCallsSchema = z.array(toolCallFragmentSchema).nullish();

/** The `tool_calls` of a non-stream reply message, read as the stream reads them: an id, name or arguments of the wrong type throws `ProviderEventError`. */
export function assertToolCallsReadable(toolCalls: unknown): void {
  const parsed = wholeToolCallsSchema.safeParse(toolCalls);
  if (parsed.success) return;
  const at = issuePath(parsed.error.issues);
  throw new ProviderEventError(`choices.0.message.tool_calls is malformed${at ? ` at ${at}` : ""}`);
}

const choiceSchema = z.object({
  finish_reason: nullishText,
  id_slot: loggedInteger,
  /** Kept with its other fields: the reasoning channels are read by `reasoningOf`. */
  delta: z
    .object({ content: nullishText, tool_calls: z.array(toolCallFragmentSchema).nullish() })
    .loose()
    .nullish(),
});

/** The fields every chunk may carry; usage and timings stay opaque here, their readers below never failing the turn. */
const chunkHeadSchema = z.object({
  id: nullishText,
  usage: z.unknown().optional(),
  timings: z.unknown().optional(),
});
export type ChunkHead = z.infer<typeof chunkHeadSchema>;

const chunkSchema = chunkHeadSchema.extend({
  id_slot: loggedInteger,
  /** Only the first choice is read: one is asked for. */
  choices: z.union([z.tuple([choiceSchema], z.unknown()), z.tuple([])]).nullish(),
});
export type OpenAiChunk = z.infer<typeof chunkSchema>;

/** A chunk; a prompt progress chunk, whose choices are not read; an error event. */
type StreamLine =
  | { readonly kind: "chunk"; readonly chunk: OpenAiChunk }
  | { readonly kind: "progress"; readonly chunk: ChunkHead; readonly progress: Fields }
  | { readonly kind: "error"; readonly error: unknown };

function refusedUnlessParsed<T>(schema: z.ZodType<T>, raw: Fields): T {
  const result = schema.safeParse(raw);
  if (result.success) return result.data;
  const at = issuePath(result.error.issues);
  throw new ProviderEventError(`OpenAI-compatible stream chunk is malformed${at ? ` at ${at}` : ""}`);
}

/** One decoded line; `null` for a value that is not an object (skipped). An error with no choices is never refused; another malformed chunk throws, naming the path, never a value. */
export function parseOpenAiChunk(raw: unknown): StreamLine | null {
  if (!estDict(raw)) return null;
  if (!isUnset(raw["error"]) && isUnset(raw["choices"])) return { kind: "error", error: raw["error"] };
  const progress = reportOf(raw["prompt_progress"], "prompt_progress");
  if (progress !== undefined)
    return { kind: "progress", chunk: refusedUnlessParsed(chunkHeadSchema, raw), progress };
  return { kind: "chunk", chunk: refusedUnlessParsed(chunkSchema, raw) };
}

/** The first reasoning channel of `CHAMPS_REFLEXION` holding text; a channel set to something else is ignored with a warning naming its path. */
export function reasoningOf(delta: Fields): string {
  for (const field of CHAMPS_REFLEXION) {
    const value = delta[field];
    if (typeof value === "string") {
      if (value) return value;
    } else if (value !== undefined && value !== null)
      warnThrottled(
        "[llm] stream reasoning that is not text ignored",
        new ProviderEventError(`choices.0.delta.${field} is not text`),
        log,
      );
  }
  return "";
}

/** The usage, timings or progress object of one chunk; an unset value reports nothing, another non-object is ignored with a warning. */
export function reportOf(value: unknown, field: string): Fields | undefined {
  if (isUnset(value)) return undefined;
  if (estDict(value)) return value;
  warnThrottled(
    `[llm] stream ${field} that is not an object ignored`,
    new ProviderEventError(`${field} is not an object`),
    log,
  );
  return undefined;
}

/** Ignored with one throttled warning naming the field and the path: the answer stands without it. */
function accepted<T>(schema: z.ZodType<T>, value: Fields, field: string): T | undefined {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const at = issuePath(parsed.error.issues);
  warnThrottled(
    `[llm] stream ${field} ignored`,
    new ProviderEventError(`${field}${at ? ` at ${at}` : ""} does not parse`),
    log,
  );
  return undefined;
}

/** The counts the loop reads; other keys travel with the report as the engine sent them. */
const usageReportSchema = z.object({
  prompt_tokens: nullishCount,
  completion_tokens: nullishCount,
  cache_read_input_tokens: nullishCount,
  cache_creation_input_tokens: nullishCount,
  /** Not an object: no cache from it, and the report stands. */
  prompt_tokens_details: z.unknown().optional(),
});

interface UsageReading {
  readonly usage: Usage;
  /** The report has a `prompt_tokens_details` object, which names the cached part even as 0. */
  readonly cacheReported: boolean;
  /** The cache read comes from the details or `timings.cache_n`, the report having no `cache_read_input_tokens`. */
  readonly cacheDerived: boolean;
}

/** Cache read when the report does not give it: `cached_tokens` of the details when sent, else llama-server's `cache_n`; a value that is not a count is none. */
function derivedCache(details: unknown, timings: Fields): number {
  const sent = estDict(details) ? details["cached_tokens"] : undefined;
  const value = sent === undefined || sent === null ? timings["cache_n"] : sent;
  return isCount(value) ? value : 0;
}

/** The token counts of the last usage report, `undefined` when there is none or it does not parse (then with a warning). */
export function readOpenAiUsage(report: Fields, timings: Fields): UsageReading | undefined {
  if (Object.keys(report).length === 0) return undefined;
  const u = accepted(usageReportSchema, report, "usage");
  if (u === undefined) return undefined;
  const sentCache = u.cache_read_input_tokens !== undefined;
  const prompt = u.prompt_tokens ?? 0;
  const completion = u.completion_tokens ?? 0;
  return {
    usage: {
      prompt_tokens: prompt,
      completion_tokens: completion,
      total_tokens: prompt + completion,
      cache_read_input_tokens: sentCache
        ? (u.cache_read_input_tokens ?? 0)
        : derivedCache(u.prompt_tokens_details, timings),
      cache_creation_input_tokens: u.cache_creation_input_tokens ?? 0,
    },
    cacheReported: estDict(u.prompt_tokens_details),
    cacheDerived: !sentCache,
  };
}

/** The llama-server timings fields the loop reads as numbers. */
const timingsSchema = z.object({
  cache_n: nullishCount,
  prompt_n: nullishCount,
  predicted_n: nullishCount,
  prompt_ms: z.number().nullish(),
  predicted_ms: z.number().nullish(),
  prompt_per_token_ms: z.number().nullish(),
  predicted_per_token_ms: z.number().nullish(),
});

/** The last timings object as sent, or `{}` when one of its read fields is not a number (with a warning). */
export function readTimings(timings: Fields): Fields {
  if (Object.keys(timings).length === 0) return timings;
  return accepted(timingsSchema, timings, "timings") === undefined ? {} : timings;
}

const promptProgressSchema = z.object({
  total: nullishCount,
  cache: nullishCount,
  processed: nullishCount,
  time_ms: z.number().nullish(),
});

/** Whether a prompt progress can be shown: its counts are counts (otherwise a warning, and it is not shown). */
export function isShownProgress(progress: Fields): boolean {
  return accepted(promptProgressSchema, progress, "prompt_progress") !== undefined;
}

/** Stream error type → equivalent HTTP status when the event carries none. */
const SSE_ERROR_STATUS: Readonly<Record<string, number>> = {
  exceed_context_size_error: 400,
  invalid_request_error: 400,
  authentication_error: 401,
  permission_error: 403,
  not_found_error: 404,
  rate_limit_error: 429,
  rate_limit_exceeded: 429,
  insufficient_quota: 429,
  overloaded_error: 529,
  unavailable_error: 503,
};

const UNNAMED_ERROR = "erreur de flux";

function statusOfCode(code: unknown): number {
  const n =
    typeof code === "string"
      ? (integerFromText(code, { trim: false, sign: "none", unbounded: true }) ?? code)
      : code;
  return typeof n === "number" && Number.isInteger(n) && n >= 400 && n <= 599 ? n : 0;
}

function statusOfName(name: unknown): number {
  return typeof name === "string" && Object.hasOwn(SSE_ERROR_STATUS, name)
    ? (SSE_ERROR_STATUS[name] ?? 0)
    : 0;
}

/** A value that is not text, as JSON text (numbers and booleans as written). */
function shownAsText(v: unknown): string {
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return JSON.stringify(v);
}

/** The error of an `error:` line: its own `error` field when it has one (even null), else the whole value. */
export function errorOfLine(value: unknown): unknown {
  return estDict(value) && Object.hasOwn(value, "error") ? value["error"] : value;
}

interface StreamErrorReading {
  readonly status: number;
  readonly text: string;
  /** The error object as sent, or one holding its text when it was not an object. */
  readonly fields: Fields;
}

/** Status, text and body of an error event, whatever it holds: code, type and message are read on their own, so an error is never refused. */
export function readStreamError(event: unknown): StreamErrorReading {
  const fields: Fields = estDict(event)
    ? event
    : { message: isUnset(event) ? UNNAMED_ERROR : shownAsText(event) };
  const status =
    statusOfCode(fields["code"]) || statusOfName(fields["type"]) || statusOfName(fields["code"]) || 500;
  const shown = isUnset(fields["message"]) ? fields["type"] : fields["message"];
  return { status, text: isUnset(shown) ? UNNAMED_ERROR : shownAsText(shown), fields };
}
