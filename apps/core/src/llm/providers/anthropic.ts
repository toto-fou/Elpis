// SPDX-License-Identifier: MIT
/** apps/core/src/llm/providers/anthropic.ts — adaptateur natif de l'API Messages d'Anthropic : traduction OpenAI → Anthropic, flux SSE normalisé vers les mêmes rappels. */
import {
  bigintsAsRawJson,
  estDict,
  parseJsonLongInts,
  parseStoredJson,
  stringifyExactInts,
  warnThrottled,
  trimEndChars,
  setBounded,
} from "@elpis/common";
import type { Dict } from "@elpis/common";

import {
  argumentsTooDeep,
  callFunction,
  callName,
  idText,
  partText,
  resultName,
  roleOf,
  textContent,
  toolCallsOf,
} from "../../context/history-message";
import { z } from "zod";

import { journal } from "../../journal";
import { avecFlux, CancelledError, getLlmClient } from "../client-http";
import type { ReponseFlux } from "../client-http";
import { count, parseByField } from "../engine-replies-schema";
import { executions } from "../ports";
import { providerHttpError, ProviderError, ProviderEventError, ProviderRefusal } from "../reprises";
import type { Usage } from "../usage";
import { parseAnthropicEvent, readAnthropicUsage } from "./anthropic-events-schema";
import type { AnthropicEvent, AnthropicUsage, RedactedThinkingBlock } from "./anthropic-events-schema";
import type { CibleTransport } from "./openai-compat";

const log = journal("anthropic");

const ANTHROPIC_VERSION = "2023-06-01";
const DEFAULT_ANTHROPIC_MODEL = "claude-sonnet-4-6";
/** Default `max_tokens` of a streamed request, as the Claude API advises; capped by the model's announced output limit. */
const DEFAULT_MAX_TOKENS = 64_000;
const DEFAULT_THINKING_BUDGET = 10000;
/** Lets a request drop the thinking blocks written before a change of the history, instead of a 400. */
const BINDING_BETA = "thinking-binding-controls-2026-08-01";
/** API roots that refused `block_binding` (gateways): not sent there again. */
const withoutBinding = new Set<string>();

/** Type d'un événement `error` du flux → code HTTP que l'API aurait rendu. */
const STREAM_ERROR_STATUS: Readonly<Record<string, number>> = {
  invalid_request_error: 400,
  authentication_error: 401,
  billing_error: 402,
  permission_error: 403,
  not_found_error: 404,
  request_too_large: 413,
  rate_limit_error: 429,
  api_error: 500,
  timeout_error: 504,
  overloaded_error: 529,
};

/** Cible d'Anthropic : base, clé, modèle. */
type CibleAnthropic = Pick<CibleTransport, "baseUrl" | "apiKey" | "model">;

/** Racine de l'API (sans `/v1` ni `/v1/messages`). */
export function apiRoot(target: CibleAnthropic): string {
  const base = trimEndChars((target.baseUrl || "https://api.anthropic.com").trim(), "/");
  for (const suffixe of ["/v1/messages", "/v1"])
    if (base.endsWith(suffixe)) return base.slice(0, -suffixe.length);
  return base;
}

export function messagesUrl(target: CibleAnthropic): string {
  return apiRoot(target) + "/v1/messages";
}

export function buildHeaders(target: Pick<CibleAnthropic, "apiKey">): Record<string, string> {
  return {
    "x-api-key": target.apiKey || "",
    "anthropic-version": ANTHROPIC_VERSION,
    "content-type": "application/json",
  };
}

/** `data:image/png;base64,XXXX` → `[media, b64]`, sinon `null`. */
export function parseDataUrl(url: unknown): [string, string] | null {
  if (typeof url !== "string" || !url.startsWith("data:")) return null;
  const virgule = url.indexOf(",");
  if (virgule < 0) return null;
  const tete = url.slice(0, virgule);
  const media = tete.slice(5).split(";", 1)[0] || "image/png";
  return [media, url.slice(virgule + 1)];
}

/** `content` OpenAI (texte ou liste multimodale) → blocs Anthropic ; jamais de bloc texte vide ou blanc. */
function contentToAnthropicBlocks(content: unknown): Dict[] {
  if (content === null || content === undefined) return [];
  if (typeof content === "string") return content.trim() ? [{ type: "text", text: content }] : [];
  const blocs: Dict[] = [];
  if (Array.isArray(content)) {
    for (const part of content) {
      if (!estDict(part)) {
        if (typeof part === "string" && part.trim()) blocs.push({ type: "text", text: part });
        continue;
      }
      const type = part["type"];
      if (type === "text") {
        const texte = partText(part) ?? "";
        if (texte.trim()) blocs.push({ type: "text", text: texte });
      } else if (type === "image_url") {
        const url = imageUrl(part["image_url"]);
        const lu = parseDataUrl(url);
        if (lu) blocs.push({ type: "image", source: { type: "base64", media_type: lu[0], data: lu[1] } });
        else if (url) blocs.push({ type: "image", source: { type: "url", url } });
      }
    }
  }
  return blocs;
}

/** URL of an `image_url` part: the text of its `url`, "" for any other form. */
function imageUrl(imageUrlField: unknown): string {
  const url = estDict(imageUrlField) ? imageUrlField["url"] : undefined;
  return typeof url === "string" ? url : "";
}

/** JSON text of a value; `undefined` is written `null`, a long integer with its digits. */
function jsonText(v: unknown): string {
  return stringifyExactInts(v === undefined ? null : v);
}

/** An id as written when it is one (text or a whole number), else "". */
function idOrEmpty(v: unknown): unknown {
  return idText(v) === null ? "" : v;
}

/** Arguments of a call: JSON text decoded, an integer beyond 2^53 as a raw JSON value of its digits (the request holds no `bigint`, so `JSON.stringify` writes it whatever its nesting), except in arguments nested deeper than the loop runs, read by `JSON.parse`; blank text is no argument; text that is not JSON, or holds an integer that cannot be read exactly, is kept under `_raw`; any other value as written. */
function callArgumentsOf(fn: Readonly<Dict> | null): unknown {
  const args = fn?.["arguments"];
  if (typeof args !== "string") return args;
  if (!args.trim()) return {};
  try {
    const plain: unknown = JSON.parse(args);
    if (argumentsTooDeep(plain)) return plain;
    const exact = parseJsonLongInts(args);
    return estDict(exact) ? bigintsAsRawJson(exact) : exact;
  } catch (e) {
    if (!(e instanceof SyntaxError || e instanceof RangeError)) throw e;
    return { _raw: args };
  }
}

function isThinkingBlock(b: unknown): b is Dict {
  return estDict(b) && (b["type"] === "thinking" || b["type"] === "redacted_thinking");
}

/** Assistant message → blocks: its content, thinking given back before its calls (with tools), then each call that is an object as `tool_use` or as text. */
function assistantBlocks(m: Readonly<Dict>, withTools: boolean): Dict[] {
  let blocks = contentToAnthropicBlocks(m["content"]);
  const calls = toolCallsOf(m);
  const thinking = withTools ? m["_anthropic_thinking"] : null;
  if (Array.isArray(thinking) && Array.isArray(calls))
    blocks = [...thinking.filter(isThinkingBlock).map((b) => ({ ...b })), ...blocks];
  for (const tc of Array.isArray(calls) ? calls : []) {
    if (!estDict(tc)) continue;
    const args = callArgumentsOf(callFunction(tc));
    const name = callName(tc) ?? "";
    if (!withTools) {
      blocks.push({ type: "text", text: `[appel d'outil ${name}] ${jsonText(args)}` });
      continue;
    }
    blocks.push({ type: "tool_use", id: idOrEmpty(tc["id"]), name, input: estDict(args) ? args : {} });
  }
  return blocks;
}

/** `[system, messages]` Anthropic depuis l'historique OpenAI (pure) ; sans outils, appels et résultats rendus en texte. */
export function toAnthropicMessages(
  messages: readonly unknown[] | null | undefined,
  options: { withTools?: boolean } = {},
): [string, Dict[]] {
  const avecOutils = options.withTools ?? true;
  const systeme: string[] = [];
  const sortie: Dict[] = [];
  for (const m of messages ?? []) {
    if (!estDict(m)) continue;
    const role = roleOf(m);
    if (role === "system") {
      const c = textContent(m);
      if (c) systeme.push(c);
      else
        for (const b of contentToAnthropicBlocks(m["content"]))
          if (typeof b["text"] === "string") systeme.push(b["text"]);
      continue;
    }
    if (role === "tool" && !avecOutils) {
      const c = m["content"];
      const res = typeof c === "string" ? c : jsonText(c);
      if (res.trim())
        sortie.push({
          role: "user",
          content: [{ type: "text", text: `[résultat d'outil ${resultName(m) ?? ""}]\n${res}`.trim() }],
        });
      continue;
    }
    if (role === "tool") {
      const c = m["content"];
      const id = idText(m["tool_call_id"]) === null ? m["id"] : m["tool_call_id"];
      sortie.push({
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: idOrEmpty(id),
            content: typeof c === "string" ? c : jsonText(c),
          },
        ],
      });
      continue;
    }
    if (role === "assistant") {
      const blocs = assistantBlocks(m, avecOutils);
      if (blocs.length > 0) sortie.push({ role: "assistant", content: blocs });
      continue;
    }
    const blocs = contentToAnthropicBlocks(m["content"]);
    if (blocs.length > 0) sortie.push({ role: "user", content: blocs });
  }
  return [
    systeme
      .filter((s) => s)
      .join("\n\n")
      .trim(),
    mergeSameRoles(sortie),
  ];
}

/** Rôles consécutifs identiques fusionnés (alternance stricte), `tool_result` en tête d'un user. */
function mergeSameRoles(msgs: Dict[]): Dict[] {
  const sortie: Dict[] = [];
  for (const m of msgs) {
    const dernier = sortie[sortie.length - 1];
    if (dernier !== undefined && dernier["role"] === m["role"])
      sortie[sortie.length - 1] = {
        role: m["role"],
        content: [...(dernier["content"] as unknown[]), ...(m["content"] as unknown[])],
      };
    else sortie.push(m);
  }
  for (const m of sortie) {
    if (m["role"] !== "user") continue;
    const blocs = m["content"] as Dict[];
    const resultats = blocs.filter((b) => b["type"] === "tool_result");
    if (resultats.length > 0)
      m["content"] = [...resultats, ...blocs.filter((b) => b["type"] !== "tool_result")];
  }
  return sortie;
}

/** An input schema with at least one key; an empty one reads as none. */
function inputSchema(parameters: unknown): Dict {
  return estDict(parameters) && Object.keys(parameters).length > 0
    ? parameters
    : { type: "object", properties: {} };
}

/** OpenAI `tools[]` → Anthropic tool schema, sorted by name: the order is part of the cached prefix (pure). */
export function toAnthropicTools(toolsPayload: readonly unknown[] | null | undefined): Dict[] {
  const sortie: Dict[] = [];
  for (const t of toolsPayload ?? []) {
    if (!estDict(t)) continue;
    const f = t["function"];
    const fn = estDict(f) ? f : t;
    const nom = fn["name"];
    if (typeof nom !== "string" || nom === "") continue;
    const description = fn["description"];
    sortie.push({
      name: nom,
      description: typeof description === "string" ? description : "",
      input_schema: inputSchema(fn["parameters"]),
    });
  }
  const name = (t: Dict): string => t["name"] as string;
  return sortie.sort((a, b) => (name(a) < name(b) ? -1 : name(a) > name(b) ? 1 : 0));
}

/** The user's `max_tokens` (or `max_completion_tokens`), else the default; never above `outputCap` when the model announced one (0 = unknown). */
function resolveMaxTokens(samplingOverride: unknown, outputCap: number): number {
  let n = DEFAULT_MAX_TOKENS;
  if (estDict(samplingOverride)) {
    for (const k of ["max_tokens", "max_completion_tokens"]) {
      const v = samplingOverride[k];
      if ((typeof v === "number" || typeof v === "boolean") && Number(v) > 0) {
        n = Math.trunc(Number(v));
        break;
      }
    }
  }
  return outputCap > 0 ? Math.min(n, outputCap) : n;
}

/** Context window and output cap of one Claude model, in tokens; 0 = not announced. */
export interface ClaudeLimits {
  readonly inputTokens: number;
  readonly outputTokens: number;
}

const limitsSchema = z.object({ max_input_tokens: count, max_tokens: count });
const KNOWN_LIMITS_TTL_S = 3600.0;
const UNKNOWN_LIMITS_TTL_S = 60.0;
const limitsCache = new Map<string, [ClaudeLimits | null, number]>();

/** `max_input_tokens` and `max_tokens` from the Models API (`GET /v1/models/{id}`); `null` when it does not answer (kept 60 s, an answer 1 h). */
export async function claudeLimits(target: CibleAnthropic, model: string): Promise<ClaudeLimits | null> {
  const id = model.trim();
  if (!id) return null;
  const cle = JSON.stringify([apiRoot(target), id]);
  const maintenant = performance.now() / 1000;
  const hit = limitsCache.get(cle);
  if (hit !== undefined && maintenant - hit[1] < (hit[0] ? KNOWN_LIMITS_TTL_S : UNKNOWN_LIMITS_TTL_S))
    return hit[0];
  let limits: ClaudeLimits | null = null;
  try {
    const r = await getLlmClient(target.baseUrl || "https://api.anthropic.com").get(
      `${apiRoot(target)}/v1/models/${encodeURIComponent(id)}`,
      { headers: buildHeaders(target), timeout: 3.0 },
    );
    if (r.statusCode === 200) {
      const v = parseByField("Anthropic model", limitsSchema, r.json()).value;
      if (v) limits = { inputTokens: v.max_input_tokens ?? 0, outputTokens: v.max_tokens ?? 0 };
      if (limits) log.info(`Models API: ${id} window=${limits.inputTokens} output=${limits.outputTokens}`);
    } else log.warn(`Models API: HTTP ${r.statusCode} for ${id}, limits unknown`);
  } catch (e) {
    warnThrottled("[llm] Anthropic Models API unreachable, model limits unknown", e, log);
  }
  setBounded(limitsCache, cle, [limits, maintenant]);
  return limits;
}

const CLAUDE_VERSION_RE = /claude-(?:opus|sonnet|haiku)-(\d+)(?:-(\d{1,2}))?(?!\d)/u;
const CLAUDE_LEGACY_RE = /claude-(\d+)(?:-(\d))?-(?:opus|sonnet|haiku)/u;

/** `[majeur, mineur]` d'un identifiant Claude, `null` si inconnu (alias maison). */
export function claudeVersion(model: string | null | undefined): [number, number] | null {
  const m = CLAUDE_VERSION_RE.exec(model || "") ?? CLAUDE_LEGACY_RE.exec(model || "");
  if (m === null) return null;
  return [Number(m[1]), Number(m[2] ?? 0)];
}

/** Niveaux d'`output_config.effort` de Claude, du plus bas au plus haut. */
const EFFORTS_CLAUDE: readonly string[] = ["low", "medium", "high", "xhigh", "max"];

/** Niveaux d'effort acceptés par le modèle (pure) : tous dès 4.7 et sur Fable/Mythos, sans `xhigh` en 4.6, trois sur Opus 4.5, aucun sinon (refus 400). */
export function effortsClaude(model: string | null | undefined): string[] {
  const id = model || "";
  if (/claude-(?:fable|mythos)-/u.test(id)) return [...EFFORTS_CLAUDE];
  const v = claudeVersion(id);
  if (v === null || v[0] < 4) return [];
  if (v[0] > 4 || v[1] >= 7) return [...EFFORTS_CLAUDE];
  if (v[1] === 6) return ["low", "medium", "high", "max"];
  return v[1] === 5 && id.includes("opus") ? ["low", "medium", "high"] : [];
}

/** Paramètre `thinking` adapté au modèle (pure) : `adaptive` dès 4.6 ou inconnu, budget avant, rien avant 3.7. */
export function thinkingConfig(model: string, maxTokens: number): Dict | null {
  const v = claudeVersion(model);
  if (v === null || v[0] > 4 || (v[0] === 4 && v[1] >= 6)) return { type: "adaptive", display: "summarized" };
  if (v[0] < 3 || (v[0] === 3 && v[1] < 7)) return null;
  const budget = Math.min(DEFAULT_THINKING_BUDGET, Math.trunc(maxTokens) - 1024);
  if (budget < 1024) return null;
  return { type: "enabled", budget_tokens: budget };
}

const FABLE_VERSION_RE = /claude-(?:fable|mythos)-(\d+)(?:-(\d{1,2}))?(?!\d)/u;

/** Models that tie a thinking block to what precedes it (Opus, Sonnet, Haiku 5.5, Fable, Mythos 5.1 and later); they think even without the `thinking` parameter. */
export function bindsThinking(model: string): boolean {
  const fable = FABLE_VERSION_RE.exec(model);
  const v = fable ? [Number(fable[1]), Number(fable[2] ?? 0)] : claudeVersion(model);
  return v !== null && (v[0]! > 5 || (v[0] === 5 && v[1]! >= (fable ? 1 : 5)));
}

/** Ephemeral cache breakpoints (5 min): end of the system (tools and system), last two questions (fallback when what follows changes), last block that can carry one; mutates `corps`. */
export function poserPointsCache(corps: Dict): void {
  const systeme = corps["system"];
  if (typeof systeme === "string" && systeme)
    corps["system"] = [{ type: "text", text: systeme, cache_control: { type: "ephemeral" } }];
  const msgs = corps["messages"];
  if (!Array.isArray(msgs)) return;
  const isQuestion = (m: unknown): boolean =>
    estDict(m) &&
    m["role"] === "user" &&
    Array.isArray(m["content"]) &&
    !m["content"].some((b) => estDict(b) && b["type"] === "tool_result");
  for (const m of new Set<unknown>([...msgs.filter(isQuestion).slice(-2), msgs.at(-1)])) {
    const blocks = estDict(m) ? m["content"] : null;
    if (!Array.isArray(blocks)) continue;
    const i = blocks.findLastIndex((b) => estDict(b) && !isThinkingBlock(b));
    if (i >= 0) blocks[i] = { ...(blocks[i] as Dict), cache_control: { type: "ephemeral" } };
  }
}

/** Corps `/v1/messages` (pure) : pas de sampling, `max_tokens` borné par le plafond annoncé du modèle, réflexion adaptative même avec outils (budget fixe : sans outils seulement), effort si le modèle l'accepte ; points de cache sur demande. */
export function buildBody(
  target: CibleAnthropic,
  messages: readonly unknown[],
  options: {
    toolsPayload?: readonly unknown[] | null;
    samplingOverride?: unknown;
    thinkingMode?: boolean;
    model?: string | null;
    stream?: boolean;
    cache?: boolean;
    outputCap?: number;
    /** Drop the thinking blocks a change of the history made invalid (models that bind them). */
    dropStaleThinking?: boolean;
  } = {},
): Dict {
  const outils = toAnthropicTools(options.toolsPayload ?? null);
  const [systeme, msgs] = toAnthropicMessages(messages, { withTools: outils.length > 0 });
  const corps: Dict = {
    model: options.model || target.model || DEFAULT_ANTHROPIC_MODEL,
    messages: msgs,
    max_tokens: resolveMaxTokens(options.samplingOverride, options.outputCap ?? 0),
    stream: options.stream ?? true,
  };
  if (systeme) corps["system"] = systeme;
  if (outils.length > 0) corps["tools"] = outils;
  if (options.thinkingMode ?? false) {
    const cfg = thinkingConfig(corps["model"] as string, corps["max_tokens"] as number);
    if (cfg && (outils.length === 0 || cfg["type"] === "adaptive")) corps["thinking"] = cfg;
  }
  if (options.dropStaleThinking && bindsThinking(corps["model"] as string))
    corps["thinking"] = {
      type: "adaptive",
      ...(corps["thinking"] as Dict | undefined),
      block_binding: { prefix_mismatch_behavior: "drop_block" },
    };
  const effort = estDict(options.samplingOverride) ? options.samplingOverride["reasoning_effort"] : null;
  if (typeof effort === "string" && effortsClaude(corps["model"] as string).includes(effort))
    corps["output_config"] = { effort };
  if (options.cache) poserPointsCache(corps);
  return corps;
}

/** Decoded JSON of each `data:` line of an Anthropic SSE stream; a line that is not JSON is skipped and traced. */
export async function* iterSse(resp: Pick<ReponseFlux, "aiterLines">): AsyncGenerator<unknown> {
  for await (const raw of resp.aiterLines()) {
    let line = raw.trim();
    if (!line || line.startsWith("event:") || line.startsWith(":")) continue;
    if (line.startsWith("data:")) line = line.slice(5).trim();
    if (!line || line === "[DONE]") continue;
    let value: unknown;
    try {
      value = parseStoredJson(line);
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e;
      warnThrottled("[llm] anthropic stream line is not JSON, skipped", e, log);
      continue;
    }
    yield value;
  }
}

type TokenCallback = ((token: string) => Promise<void> | void) | null | undefined;
type ToolDeltaCallback =
  ((index: number, name: string, args: string) => Promise<void> | void) | null | undefined;

interface StreamCallbacks {
  onContentToken?: TokenCallback;
  onThinkingToken?: TokenCallback;
  onToolCallDelta?: ToolDeltaCallback;
  isCancelled?: (() => boolean) | null;
  signal?: AbortSignal;
}

/** Runs a display callback; its failure is traced and never stops the stream. */
async function notifyDisplay(fn: () => Promise<void> | void): Promise<void> {
  try {
    await fn();
  } catch (e) {
    warnThrottled("[llm] anthropic display callback failed", e);
  }
}

/** A tool call in the OpenAI shape the tools path returns. */
interface ToolCall {
  readonly id: string;
  readonly type: "function";
  readonly function: { readonly name: string; readonly arguments: string };
}

/** A thinking block kept for the replay, as the API must receive it back. */
type ThinkingBlock =
  | { readonly type: "thinking"; readonly thinking: string; readonly signature: string }
  | RedactedThinkingBlock;

/** What one streamed message produced; keys keep the names the tools path and the recorded vectors use. */
type AnthropicReply = {
  readonly content: string;
  readonly thinking: string;
  readonly tool_calls: readonly ToolCall[];
  readonly thinking_blocks: readonly ThinkingBlock[];
  readonly usage: Usage;
  readonly stop_reason: string;
  readonly model: string;
};

/** A block by index; it stays after its stop, where late text, thinking and signature deltas still reach it. */
type Block = { stopped: boolean } & (
  | {
      readonly kind: "tool_use";
      readonly id: string;
      readonly name: string;
      readonly oaiIndex: number;
      json: string;
    }
  | { readonly kind: "thinking"; readonly block: { type: "thinking"; thinking: string; signature: string } }
  | { readonly kind: "redacted_thinking"; readonly block: RedactedThinkingBlock }
  | { readonly kind: "text" }
  | { readonly kind: "other" }
);

interface Reading {
  readonly content: string[];
  readonly thinking: string[];
  readonly thinkingBlocks: ThinkingBlock[];
  readonly toolCalls: ToolCall[];
  readonly blocks: Map<number, Block>;
  usage: AnthropicUsage;
  stopReason: string;
  refusal: ProviderRefusal | null;
  model: string;
  truncatedArgs: boolean;
  nextToolIndex: number;
}

type EventOf<T extends AnthropicEvent["type"]> = Extract<AnthropicEvent, { type: T }>;

/** Counts of a later event replace earlier ones (the API reports them cumulated); a count it does not report keeps its value. */
function mergeUsage(acc: AnthropicUsage, next: AnthropicUsage | undefined): AnthropicUsage {
  if (next === undefined) return acc;
  return {
    input_tokens: next.input_tokens ?? acc.input_tokens,
    output_tokens: next.output_tokens ?? acc.output_tokens,
    cache_read_input_tokens: next.cache_read_input_tokens ?? acc.cache_read_input_tokens,
    cache_creation_input_tokens: next.cache_creation_input_tokens ?? acc.cache_creation_input_tokens,
  };
}

async function startBlock(
  r: Reading,
  event: EventOf<"content_block_start">,
  callbacks: StreamCallbacks,
): Promise<void> {
  const block = event.content_block;
  if (block?.type === "tool_use") {
    const oaiIndex = r.nextToolIndex++;
    const name = block.name ?? "";
    r.blocks.set(event.index, {
      stopped: false,
      kind: "tool_use",
      id: block.id || `call_${oaiIndex}`,
      name,
      oaiIndex,
      json: "",
    });
    const onTool = callbacks.onToolCallDelta;
    if (onTool) await notifyDisplay(() => onTool(oaiIndex, name, ""));
  } else if (block?.type === "thinking")
    r.blocks.set(event.index, {
      stopped: false,
      kind: "thinking",
      block: { type: "thinking", thinking: block.thinking ?? "", signature: block.signature ?? "" },
    });
  else if (block?.type === "redacted_thinking")
    r.blocks.set(event.index, { stopped: false, kind: "redacted_thinking", block });
  else if (block?.type === "text") r.blocks.set(event.index, { stopped: false, kind: "text" });
  else r.blocks.set(event.index, { stopped: false, kind: "other" });
}

/** Text and thinking need no open block, whatever its kind; tool arguments go to an open tool block, are skipped on a block of unknown kind, refused elsewhere. */
async function applyDelta(
  r: Reading,
  event: EventOf<"content_block_delta">,
  callbacks: StreamCallbacks,
): Promise<void> {
  const block = r.blocks.get(event.index);
  const delta = event.delta;
  if (delta?.type === "text_delta" && delta.text) {
    r.content.push(delta.text);
    if (callbacks.onContentToken) await callbacks.onContentToken(delta.text);
  } else if (delta?.type === "thinking_delta" && delta.thinking) {
    if (block?.kind === "thinking") block.block.thinking += delta.thinking;
    r.thinking.push(delta.thinking);
    if (callbacks.onThinkingToken) await callbacks.onThinkingToken(delta.thinking);
  } else if (delta?.type === "signature_delta" && block?.kind === "thinking")
    block.block.signature += delta.signature ?? "";
  else if (delta?.type === "input_json_delta") {
    if (block?.kind === "other") {
      log.debug("[llm] anthropic stream tool arguments of a block of unknown kind, skipped");
      return;
    }
    if (block?.kind !== "tool_use" || block.stopped)
      throw new ProviderEventError(`Anthropic stream event ${event.type} names no open tool block`);
    const fragment = delta.partial_json ?? "";
    block.json += fragment;
    const onTool = callbacks.onToolCallDelta;
    if (onTool && fragment) await notifyDisplay(() => onTool(block.oaiIndex, "", fragment));
  }
}

/** The tool call of a finished block; arguments that are not JSON (cut by the output cap) become `{}`. */
function toolCall(r: Reading, block: Extract<Block, { kind: "tool_use" }>): ToolCall {
  let args = block.json.trim() || "{}";
  try {
    JSON.parse(args);
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    r.truncatedArgs = true;
    args = "{}";
  }
  return { id: block.id, type: "function", function: { name: block.name, arguments: args } };
}

/** A block is emitted once; a stop for a block that is not open (never started, or already stopped) changes nothing. */
function stopBlock(r: Reading, event: EventOf<"content_block_stop">): void {
  const block = r.blocks.get(event.index);
  if (block === undefined || block.stopped) {
    log.debug("[llm] anthropic stream stop for a block that is not open, ignored");
    return;
  }
  block.stopped = true;
  if (block.kind === "thinking") r.thinkingBlocks.push(block.block);
  else if (block.kind === "redacted_thinking") r.thinkingBlocks.push({ ...block.block });
  else if (block.kind === "tool_use") r.toolCalls.push(toolCall(r, block));
}

/** A tool block still open when the stream ends emits no call, though its name and fragments were displayed: traced. */
function warnOpenToolBlocks(r: Reading): void {
  const open = [...r.blocks].filter(([, b]) => b.kind === "tool_use" && !b.stopped).map(([index]) => index);
  if (open.length > 0)
    warnThrottled(
      "[llm] anthropic tool block open at the end of the stream, dropped",
      new ProviderEventError(`tool block ${open.join(", ")} never stopped`),
      log,
    );
}

/** Thinking dropped because the history before it changed: the cache is written again from there, so it is traced. */
function warnDroppedThinking(
  entries: readonly { readonly reason?: string | null }[] | null | undefined,
): void {
  const n = (entries ?? []).filter((e) => e.reason === "prefix_binding_mismatch").length;
  if (n > 0) log.warn(`[llm] anthropic dropped ${n} thinking block(s): the history before them changed`);
}

async function readEvent(
  r: Reading,
  event: Exclude<AnthropicEvent, { type: "error" | "message_stop" }>,
  callbacks: StreamCallbacks,
): Promise<void> {
  switch (event.type) {
    case "message_start":
      if (event.message?.model) r.model = event.message.model;
      warnDroppedThinking(event.message?.input_transformations);
      r.usage = mergeUsage(r.usage, readAnthropicUsage(event.message?.usage, event.type));
      return;
    case "content_block_start":
      return startBlock(r, event, callbacks);
    case "content_block_delta":
      return applyDelta(r, event, callbacks);
    case "content_block_stop":
      return stopBlock(r, event);
    case "message_delta":
      if (event.delta?.stop_reason) r.stopReason = event.delta.stop_reason;
      if (event.delta?.stop_reason === "refusal") {
        const d = event.delta.stop_details;
        r.refusal = new ProviderRefusal(d?.category ?? null, d?.explanation ?? null);
      }
      r.usage = mergeUsage(r.usage, readAnthropicUsage(event.usage, event.type));
      return;
    case "ping":
      return;
    case "other":
      log.debug(`[llm] anthropic stream event ${event.name.slice(0, 64) || "without type"} skipped`);
      return;
    default: {
      const exhaustive: never = event;
      return exhaustive;
    }
  }
}

/** The provider error an `error` event carries, with the status its type names (500 when unknown). */
function streamError(error: EventOf<"error">["error"], raw: unknown, url: string): ProviderError {
  const status = Object.hasOwn(STREAM_ERROR_STATUS, error.type)
    ? (STREAM_ERROR_STATUS[error.type] ?? 500)
    : 500;
  return providerHttpError(status, jsonText(raw), {
    url,
    message: `Anthropic stream error (${error.type || status}): ${error.message}`,
  });
}

/** Opens `/v1/messages` and reads the stream into one reply. */
export async function consumeStream(
  target: CibleAnthropic,
  body: Dict,
  callbacks: StreamCallbacks,
): Promise<AnthropicReply> {
  const client = getLlmClient(target.baseUrl || "https://api.anthropic.com");
  const url = messagesUrl(target);
  const thinking = body["thinking"];
  const headers = buildHeaders(target);
  if (estDict(thinking) && "block_binding" in thinking) headers["anthropic-beta"] = BINDING_BETA;
  const r: Reading = {
    content: [],
    thinking: [],
    thinkingBlocks: [],
    toolCalls: [],
    blocks: new Map(),
    usage: {},
    stopReason: "",
    refusal: null,
    model: typeof body["model"] === "string" ? body["model"] : "",
    truncatedArgs: false,
    nextToolIndex: 0,
  };
  await avecFlux(client, "POST", url, { json: body, headers, signal: callbacks.signal }, async (resp) => {
    if (resp.statusCode >= 400) {
      const text = new TextDecoder("utf-8").decode(await resp.aread());
      throw providerHttpError(resp.statusCode, text, {
        url,
        headers: resp.headers,
        message: `Anthropic ${resp.statusCode}: ${[...text].slice(0, 500).join("")}`,
      });
    }
    for await (const raw of iterSse(resp)) {
      if (callbacks.isCancelled?.() || callbacks.signal?.aborted) {
        await resp.aclose();
        throw new CancelledError("User cancelled mid-stream");
      }
      const event = parseAnthropicEvent(raw);
      if (event.type === "message_stop") break;
      if (event.type === "error") throw streamError(event.error, raw, url);
      await readEvent(r, event, callbacks);
    }
    // The reply is declined: its partial output is discarded, as the API asks.
    if (r.refusal) throw r.refusal;
    warnOpenToolBlocks(r);
  });
  try {
    executions().ajouterAppelLlm(null);
  } catch {
    log.debug("[runs] appel LLM non compté");
  }
  return {
    content: r.content.join("").trim(),
    thinking: r.thinking.join("").trim(),
    tool_calls: r.toolCalls,
    thinking_blocks: r.thinkingBlocks,
    usage: normalizeUsage(r.usage),
    stop_reason: r.truncatedArgs && r.toolCalls.length > 0 ? "max_tokens" : r.stopReason,
    model: r.model,
  };
}

/** Anthropic usage in the OpenAI shape; the input INCLUDES the cache read and written, as everywhere else. */
export function normalizeUsage(u: AnthropicUsage): Usage {
  const read = u.cache_read_input_tokens ?? 0;
  const written = u.cache_creation_input_tokens ?? 0;
  const input = (u.input_tokens ?? 0) + read + written;
  const output = u.output_tokens ?? 0;
  return {
    prompt_tokens: input,
    completion_tokens: output,
    total_tokens: input + output,
    cache_read_input_tokens: read,
    cache_creation_input_tokens: written,
  };
}

/** Anthropic `stop_reason` as an OpenAI `finish_reason` ("length" before "tool_calls"); a full context window cuts the reply like the output cap. */
export function finishFromStopReason(stopReason: string | null, options: { hasToolCalls: boolean }): string {
  if (stopReason === "max_tokens" || stopReason === "model_context_window_exceeded") return "length";
  if (options.hasToolCalls) return "tool_calls";
  return stopReason ? "stop" : "";
}

/** Stop reasons this adapter acts on (`refusal` is raised before); any other (`pause_turn` of server tools Elpis does not send, a new one) is logged as a warning. */
const HANDLED_STOP_REASONS = new Set([
  "end_turn",
  "tool_use",
  "stop_sequence",
  "max_tokens",
  "model_context_window_exceeded",
]);

interface OptionsChat {
  target: CibleAnthropic;
  model?: string | null;
  onThinkingToken?: TokenCallback;
  onContentToken?: TokenCallback;
  thinkingMode?: boolean;
  isCancelled?: (() => boolean) | null;
  samplingOverride?: unknown;
  chatId?: string | null;
  signal?: AbortSignal;
}

/** Refus 400 qui cite la réflexion (bloc lié à un autre historique, bloc attendu absent), levé avant tout jeton. */
function refusReflexion(e: unknown): boolean {
  return e instanceof ProviderError && e.response.statusCode === 400 && /thinking/iu.test(e.response.text);
}

/** Copie du corps sans réflexion : paramètre `thinking` et blocs `thinking` / `redacted_thinking` de l'historique retirés. */
function sansReflexion(corps: Dict): Dict {
  const copie: Dict = { ...corps };
  delete copie["thinking"];
  if (Array.isArray(corps["messages"]))
    copie["messages"] = corps["messages"].map((m: unknown) =>
      estDict(m) && Array.isArray(m["content"])
        ? { ...m, content: m["content"].filter((b: unknown) => !isThinkingBlock(b)) }
        : m,
    );
  return copie;
}

/** Chemin outils : dict OpenAI non streamé (`choices`, `usage`, `model`, `timings` de génération mesurés du premier delta à la fin), blocs de réflexion signés gardés pour le rejeu ; un refus lié à la réflexion est rejoué une fois sans elle. */
export async function anthropicChatWithToolsStream(
  messages: readonly unknown[],
  toolsPayload: readonly unknown[],
  options: OptionsChat & { onToolCallDelta?: ToolDeltaCallback },
): Promise<Dict> {
  const limits = await claudeLimits(
    options.target,
    options.model || options.target.model || DEFAULT_ANTHROPIC_MODEL,
  );
  const body = buildBody(options.target, messages, {
    toolsPayload,
    samplingOverride: options.samplingOverride,
    thinkingMode: options.thinkingMode ?? false,
    model: options.model ?? null,
    stream: true,
    cache: true,
    outputCap: limits?.outputTokens ?? 0,
    dropStaleThinking: !withoutBinding.has(apiRoot(options.target)),
  });
  let premierMs: number | null = null;
  const vu = (): void => void (premierMs ??= performance.now());
  const callbacks: StreamCallbacks = {
    onContentToken: async (t) => (vu(), await options.onContentToken?.(t)),
    onThinkingToken: async (t) => (vu(), await options.onThinkingToken?.(t)),
    onToolCallDelta: async (i, n, a) => (vu(), await options.onToolCallDelta?.(i, n, a)),
    isCancelled: options.isCancelled,
    signal: options.signal,
  };
  let res: AnthropicReply;
  try {
    res = await consumeStream(options.target, body, callbacks);
  } catch (e) {
    if (!refusReflexion(e)) throw e;
    const sent = body["thinking"];
    if (
      estDict(sent) &&
      "block_binding" in sent &&
      /block_binding|thinking-binding-controls/u.test(String(e))
    ) {
      log.warn(`${apiRoot(options.target)} refuses block_binding: no longer sent there`);
      withoutBinding.add(apiRoot(options.target));
      return anthropicChatWithToolsStream(messages, toolsPayload, options);
    }
    log.warn("réflexion refusée par l'API (400) : nouvel essai sans blocs de réflexion");
    premierMs = null;
    res = await consumeStream(options.target, sansReflexion(body), callbacks);
  }
  const sortie = res.usage.completion_tokens;
  const timings: Dict =
    premierMs !== null && sortie > 0
      ? {
          predicted_n: sortie,
          predicted_ms: Math.round((performance.now() - premierMs) * 10) / 10,
          source: "elpis",
        }
      : {};
  const message: Dict = { role: "assistant", content: res.content || null };
  if (res.thinking) message["reasoning_content"] = res.thinking;
  if (res.tool_calls.length > 0) {
    message["tool_calls"] = res.tool_calls;
    if (res.thinking_blocks.length > 0) message["_anthropic_thinking"] = res.thinking_blocks;
  }
  const fin = finishFromStopReason(res.stop_reason, { hasToolCalls: res.tool_calls.length > 0 });
  const trace = `[llm] anthropic ${res.model} stop_reason=${res.stop_reason || "none"}`;
  if (HANDLED_STOP_REASONS.has(res.stop_reason)) log.info(trace);
  else log.warn(`${trace}: not handled by Elpis, the reply is kept as it came`);
  return {
    choices: [{ index: 0, message, finish_reason: fin }],
    usage: res.usage,
    model: res.model,
    timings,
  };
}
