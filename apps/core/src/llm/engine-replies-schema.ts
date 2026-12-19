// SPDX-License-Identifier: MIT
/** apps/core/src/llm/engine-replies-schema.ts — what the engines answer when the core asks what they are (llama.cpp `/props`, `/slots`, `/v1/models`, `/models/sse`; vLLM `/version`; SGLang `/server_info`): one schema per reply shape, read field by field. */
import { estDict, warnThrottled } from "@elpis/common";
import { z } from "zod";

import { journal } from "../journal";
import { issuePath, nullishCount, nullishText } from "./providers/schema-parts";

const log = journal("engine_replies");

/** Largest count (tokens, slots, instances, bytes of progress) read as real; a larger number is not a size an engine has. */
const MAX_COUNT = 2 ** 31 - 1;

class EngineReplyError extends Error {
  override name = "EngineReplyError";
}

/** `null` and blank text read as absent. */
function unset(v: unknown): unknown {
  return v === null || (typeof v === "string" && v.trim() === "") ? undefined : v;
}

/** A count of tokens, slots or instances: a JSON number (its integer part) of at most 2^31 - 1; no engine writes one as text. */
const countNumber = z
  .number()
  .refine(Number.isFinite)
  .transform((n) => Math.trunc(n) + 0)
  .refine((n) => Math.abs(n) <= MAX_COUNT);

/** `countNumber`, absent when `null` or blank. */
export const count = z.preprocess(unset, countNumber.optional());

/** A flag an engine writes as a boolean or as 0/1. */
const lenientFlag = z.preprocess(
  unset,
  z
    .union([
      z.boolean(),
      z
        .number()
        .refine(Number.isFinite)
        .transform((n) => n !== 0),
    ])
    .optional(),
);

const strictFlag = z.preprocess(unset, z.boolean().optional());

/** A non-empty name or text; `null` and `""` are absent. */
const name = z.preprocess(unset, z.string().optional());

/** The positive count, `undefined` when a reply gave none (zero, negative, absent). */
export function positive(count: number | undefined): number | undefined {
  return count !== undefined && count > 0 ? count : undefined;
}

/** The first positive count of `counts`, 0 (unknown) when none is. */
export function firstPositive(...counts: readonly (number | undefined)[]): number {
  return counts.find((n) => n !== undefined && n > 0) ?? 0;
}

/** Trimmed text, `null` when blank. */
export function trimmedOrNull(text: string | undefined): string | null {
  const trimmed = text?.trim();
  return trimmed ? trimmed : null;
}

interface FieldParse<T> {
  readonly value: T | undefined;
  /** Dotted paths read as absent because they did not parse; `""` stands for the whole reply. */
  readonly dropped: readonly string[];
}

/** The field an issue is about: the path up to the first array index (a list that has one bad item is one bad field). */
function fieldPath(path: readonly PropertyKey[]): readonly PropertyKey[] {
  const index = path.findIndex((key) => typeof key === "number");
  return index === -1 ? path : path.slice(0, index);
}

function dropAt(root: unknown, path: readonly PropertyKey[]): void {
  let at = root;
  for (const key of path.slice(0, -1)) {
    if (typeof at !== "object" || at === null) return;
    at = Reflect.get(at, key);
  }
  const last = path.at(-1);
  if (typeof at === "object" && at !== null && last !== undefined) Reflect.deleteProperty(at, last);
}

function trace(label: string, path: string): void {
  const where = path === "" ? "reply" : path;
  warnThrottled(
    `[llm] ${label} ${where} ignored`,
    new EngineReplyError(`${where} of the ${label} is not readable`),
    log,
  );
}

/** Parses an object reply; a field that does not parse is read as absent, traced once per field; no reply (`null`, `undefined`) or one that is not an object gives no value. */
export function parseByField<S extends z.ZodType>(
  label: string,
  schema: S,
  raw: unknown,
): FieldParse<z.output<S>> {
  if (raw === null || raw === undefined) return { value: undefined, dropped: [""] };
  const first = schema.safeParse(raw);
  if (first.success) return { value: first.data, dropped: [] };
  if (!estDict(raw)) {
    trace(label, "");
    return { value: undefined, dropped: [""] };
  }
  const copy = structuredClone(raw);
  const fields = first.error.issues.map((issue) => fieldPath(issue.path));
  const dropped = [...new Set(first.error.issues.map((issue) => issuePath([issue])))];
  for (const path of fields) dropAt(copy, path);
  const second = schema.safeParse(copy);
  if (!second.success) {
    trace(label, "");
    return { value: undefined, dropped: [""] };
  }
  for (const path of dropped) trace(label, path);
  return { value: second.data, dropped };
}

/** The sub-objects of `/props`: the generation settings of the loaded model. */
const generationSchema = z.object({
  n_ctx: count,
  params: z.preprocess(unset, z.object({ n_ctx: count }).optional()),
  model: name,
  chat_template: name,
});

const llamaPropsSchema = z.object({
  default_generation_settings: z.preprocess(unset, generationSchema.optional()),
  n_ctx: count,
  total_slots: count,
  max_instances: count,
  role: name,
  model_alias: name,
  model: name,
  model_path: name,
  chat_template: name,
  modalities: z.preprocess(unset, z.object({ vision: strictFlag }).optional()),
  build_info: z.preprocess(unset, z.string().optional()),
});

export interface LlamaProps extends z.output<typeof llamaPropsSchema> {
  /** `default_generation_settings` is there but is not an object: the reply tells no context size. */
  readonly generationMalformed: boolean;
}

/** The fields of a llama.cpp `/props` reply; `null` when the reply is not an object. */
export function parseLlamaProps(raw: unknown): LlamaProps | null {
  const { value, dropped } = parseByField("llama.cpp /props", llamaPropsSchema, raw);
  if (value === undefined) return null;
  return { ...value, generationMalformed: dropped.includes("default_generation_settings") };
}

const slotSchema = z.object({
  id: z.preprocess(unset, countNumber.optional()),
  is_processing: lenientFlag,
  state: z
    .unknown()
    .optional()
    .transform((v) => v === 1),
});

/** Id and busy flag of a `/slots` entry (`is_processing`, else `state`; an `is_processing` that cannot be read counts as busy); `null` when the entry has no readable id. */
export function parseSlotEntry(raw: unknown): { readonly id: number; readonly busy: boolean } | null {
  const { value, dropped } = parseByField("llama.cpp /slots entry", slotSchema, raw);
  if (value?.id === undefined) return null;
  if (dropped.includes("is_processing")) return { id: value.id, busy: true };
  return { id: value.id, busy: value.is_processing ?? value.state };
}

/** What a vLLM `/version` or an SGLang `/server_info` reply says about the engine. */
const engineInfoSchema = z.object({
  version: name,
  context_length: count,
  max_total_num_tokens: count,
  max_running_requests: count,
  enable_metrics: strictFlag,
  enable_cache_report: strictFlag,
  reasoning_parser: name,
  tool_call_parser: name,
});

type EngineInfo = z.output<typeof engineInfoSchema>;

export function parseEngineInfo(raw: unknown): EngineInfo | null {
  return parseByField("engine info", engineInfoSchema, raw).value ?? null;
}

/** `failed` of a model status: a boolean or a number as written; any other form cannot be told from a failure, so it reads as failed (the status keeps its value). */
const failedFlag = z.unknown().transform((v) => {
  if (v === null || v === undefined) return false;
  if (typeof v === "boolean") return v;
  if (typeof v === "number" && Number.isFinite(v)) return v !== 0;
  return true;
});

const modelStatusSchema = z.preprocess(
  unset,
  z
    .union([
      z
        .string()
        .transform((value) => ({ value: value === "" ? undefined : value, failed: false, fromText: true })),
      z
        .object({ value: name, failed: failedFlag.optional() })
        .transform((s) => ({ value: s.value, failed: s.failed ?? false, fromText: false })),
    ])
    .optional(),
);

const modelEntrySchema = z.object({
  id: name,
  root: name,
  max_model_len: count,
  status: modelStatusSchema,
  object: name,
  owned_by: name,
  /** Relayed to the console as the engine sent it. */
  meta: z.unknown().optional(),
  multimodal: z.preprocess(unset, z.boolean().optional()),
  /** A list of names, or an object of `{supported}` by name (Anthropic). */
  capabilities: z.preprocess(
    unset,
    z
      .union([
        z.array(z.string()),
        z
          .object({ image_input: z.object({ supported: z.boolean() }).optional() })
          .transform((c) => (c.image_input?.supported === true ? ["vision"] : [])),
      ])
      .optional(),
  ),
  modalities: z.preprocess(unset, z.array(z.string()).optional()),
  /** OpenRouter. */
  architecture: z.preprocess(
    unset,
    z.object({ input_modalities: z.preprocess(unset, z.array(z.string()).optional()) }).optional(),
  ),
  /** Moonshot. */
  supports_image_in: strictFlag,
});

export interface ModelEntry extends z.output<typeof modelEntrySchema> {
  readonly id: string;
  /** The entry as the engine sent it (the vision flags look at which keys it carries). */
  readonly raw: unknown;
}

const modelListSchema = z.object({ data: z.array(z.unknown()) });

/** The models a `/v1/models` reply lists, in order; an entry with no id or whose id is not readable is left out, one field that does not parse is absent; `null` when the reply holds no list. */
export function parseModelList(raw: unknown): ModelEntry[] | null {
  const list = modelListSchema.safeParse(raw);
  if (!list.success) return null;
  const entries: ModelEntry[] = [];
  for (const item of list.data.data) {
    const { value } = parseByField("/v1/models entry", modelEntrySchema, item);
    if (value?.id === undefined) continue;
    entries.push({ ...value, id: value.id, raw: item });
  }
  return entries;
}

/** Bytes of a download: any whole number from 0 to 2^53 - 1 (model files are larger than a token count can be). */
const byteCount = z.preprocess(unset, nullishCount);

const downloadPartSchema = z.object({ done: byteCount, total: byteCount });

/** `{done, total}` bytes of each URL of a download progress; a part that does not parse is left out; `null` when there is no part. */
export function parseDownloadParts(raw: unknown): { done: number; total: number }[] | null {
  if (!estDict(raw) || Object.keys(raw).length === 0) return null;
  const parts: { done: number; total: number }[] = [];
  for (const part of Object.values(raw)) {
    const { value, dropped } = parseByField("model download part", downloadPartSchema, part);
    if (value === undefined || dropped.length > 0) continue;
    parts.push({ done: value.done ?? 0, total: value.total ?? 0 });
  }
  return parts;
}

const loadProgressSchema = z.object({
  value: z.preprocess(unset, z.number().refine(Number.isFinite).optional()),
  stages: z.preprocess(unset, z.array(z.string()).optional()),
  current: name,
  stage: name,
});

interface LoadProgress {
  /** Fraction of the load, `undefined` when the event gives none. */
  readonly value: number | undefined;
  readonly stages: readonly string[];
  /** Name of the step in progress, `""` when the event gives none. */
  readonly step: string;
}

/** The progress of a loading event; anything unreadable in it reads as no progress. */
export function parseLoadProgress(raw: unknown): LoadProgress {
  const parsed = parseByField("model load progress", loadProgressSchema, unset(raw) ?? {}).value;
  return { value: parsed?.value, stages: parsed?.stages ?? [], step: parsed?.current ?? parsed?.stage ?? "" };
}

const modelEventSchema = z.object({
  model: nullishText,
  event: nullishText,
  data: z.preprocess(unset, z.object({ status: name, progress: z.unknown().optional() }).optional()),
});

interface ModelEvent {
  readonly model: string | undefined;
  readonly event: string | undefined;
  readonly status: string | undefined;
  readonly progress: unknown;
  /** `data` is there but is not an object. */
  readonly dataMalformed: boolean;
}

/** One decoded `/models/sse` value as an event; `null` when it is not an object. */
export function parseModelEvent(raw: unknown): ModelEvent | null {
  const { value, dropped } = parseByField("model event", modelEventSchema, raw);
  if (value === undefined) return null;
  return {
    model: value.model ?? undefined,
    event: value.event ?? undefined,
    status: value.data?.status,
    progress: value.data?.progress,
    dataMalformed: dropped.includes("data"),
  };
}

const cachedTokensSchema = z.object({
  usage: z.preprocess(unset, z.object({ prompt_tokens_details: z.object({}) }).optional()),
});

/** Whether a completion reply (or its `usage`) reports `prompt_tokens_details` as an object; `null` when the reply is not an object. */
export function reportsCachedTokens(reply: unknown): boolean | null {
  if (!estDict(reply)) return null;
  const parsed = cachedTokensSchema.safeParse(reply);
  return parsed.success && parsed.data.usage !== undefined;
}

const usageDetailsSchema = z.object({ prompt_tokens_details: z.object({}) });

/** Whether a `usage` object carries `prompt_tokens_details` as an object. */
export function usageHasTokenDetails(usage: unknown): boolean {
  return usageDetailsSchema.safeParse(usage).success;
}

const healthSchema = z.object({ status: name });

/** The `status` an engine's health reply names; `"ok"` when the reply names none. */
export function healthStatus(raw: unknown): string {
  return parseByField("health", healthSchema, raw).value?.status ?? "ok";
}

const modelMetaSchema = z.object({ has_mmproj: lenientFlag });

/** Whether the `meta` of a model entry says the model has a multimodal projector. */
export function metaHasProjector(meta: unknown): boolean {
  return parseByField("model meta", modelMetaSchema, meta).value?.has_mmproj === true;
}
