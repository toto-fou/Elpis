// SPDX-License-Identifier: MIT
/** apps/core/src/llm/providers/llamacpp.ts — étages partagés des deux moteurs de flux : corps de requête llama.cpp et consommation du flux SSE (lu ligne à ligne). */
import { estDict, parseStoredJson, stringifyExactInts, warnThrottled } from "@elpis/common";
import { config } from "@elpis/config";
import type { Dict } from "@elpis/common";

import { isEmptyContent, messageText, reasoningContent, roleOf } from "../../context/history-message";
import { journal } from "../../journal";
import { CancelledError } from "../client-http";
import {
  applyKvCacheParams,
  clampGenerationBudget,
  LLAMA_FORCE_IDLE_SLOT,
  LLAMA_THINKING_OUTPUT_UNCAPPED,
  resolveSlotIdAsync,
} from "../constantes";
import { getModelContextSize } from "../modeles";
import { currentEngine } from "../moteurs";
import { getReasoningEffortValues } from "../parametres";
import { executions } from "../ports";
import { EFFORTS_DIALECTE_ETENDU } from "../profils";
import { providerHttpError } from "../reprises";
import type { ProviderError } from "../reprises";
import { observerUsage } from "../sonde-moteur";
import { readDecodeProgress } from "../usage";
import type { DecodeProgress } from "../usage";
import { engineCaps } from "./llama-capacites";
import {
  errorOfLine,
  isShownProgress,
  parseOpenAiChunk,
  readOpenAiUsage,
  readStreamError,
  reasoningOf,
  readTimings,
  reportOf,
} from "./openai-chunk-schema";
import type { ChunkHead, OpenAiChunk, ToolCallFragment } from "./openai-chunk-schema";

const log = journal("llama_payload");

export const STRICT_TEMPLATE_ANCHOR =
  "[SYSTEM] Mission in progress — the original request was summarized into the context above. Continue from there.";

function role(m: unknown): unknown {
  return estDict(m) ? m["role"] : undefined;
}

/** Au moins un `user` dès qu'il y a un échange (sinon le gabarit lève « No user query found in messages »). */
export function ensureUserQuery(msgs: unknown[]): unknown[] {
  if (msgs.some((m) => role(m) === "user")) return msgs;
  if (!msgs.some((m) => role(m) === "assistant" || role(m) === "tool")) return msgs;
  let position = 0;
  for (const m of msgs) {
    if (role(m) === "system") position += 1;
    else break;
  }
  log.warn(
    `aucun message user dans ${msgs.length} messages — ancre de tâche posée en position ${position} ` +
      "(sinon 500 « No user query found in messages »)",
  );
  const sortie = [...msgs];
  sortie.splice(position, 0, { role: "user", content: STRICT_TEMPLATE_ANCHOR });
  return sortie;
}

/** Assistants consécutifs en fin de liste fusionnés en un seul (clés du dernier, textes concaténés). */
export function coalesceTrailingAssistants(msgs: unknown[]): unknown[] {
  let i = msgs.length;
  while (i > 0 && role(msgs[i - 1]) === "assistant") i -= 1;
  if (msgs.length - i < 2) return msgs;
  const queue = msgs.slice(i) as Dict[];
  const fusion: Dict = { ...(queue[queue.length - 1] as Dict) };
  fusion["content"] = queue
    .map((m) => messageText(m, "\n").trim())
    .filter((t) => t)
    .join("\n\n");
  log.warn(
    `${queue.length} messages assistant consécutifs en fin de liste — fusionnés (sinon 400 « Cannot ` +
      "have 2 or more assistant messages at the end of the list »)",
  );
  return [...msgs.slice(0, i), fusion];
}

interface OptionsPayload {
  targetModel: string;
  userId: string | number;
  samplingParams: Dict;
  llamaNative: boolean;
  localLlamacpp: boolean;
  /** vLLM ou SGLang : réflexion par `chat_template_kwargs`, effort au premier niveau. */
  dialecteEtendu?: boolean;
  thinkingMode: boolean;
  chatId: string | null;
  reasoningEffort?: string | null;
  /** Field the engine reads an assistant message's reasoning from (`ProfilMoteur.dialecte.replayedReasoningField`). */
  replayedReasoningField?: "reasoning_content" | "reasoning";
  /** Limite de réflexion de la requête, posée au champ du moteur (`champBudget`). */
  reasoningBudget?: number | null;
  /** Champ de la limite de réflexion du moteur (`ProfilMoteur.dialecte.champBudget`) ; absent : aucun. */
  champBudget?: string | null;
  slotAvoidOwn?: boolean;
  /** Clé hachée pour choisir le slot (llama.cpp) ; absente, le chatId. */
  slotKey?: string | null;
  /** Slots à éviter, relus au moment du choix ; `surSlot` reçoit le slot retenu. */
  slotAvoid?: (() => Iterable<number>) | null;
  /** Slot que l'appelant veut retrouver (son dernier), relu au moment du choix. */
  slotPrefere?: (() => number | null) | null;
  surSlot?: ((slot: number) => void) | null;
}

/** `valeur` posée au chemin pointé `champ` du corps (`parent.clé` : objet parent créé ou complété). */
function poserChamp(corps: Dict, champ: string, valeur: unknown): void {
  const point = champ.indexOf(".");
  if (point < 0) {
    corps[champ] = valeur;
    return;
  }
  const parent = champ.slice(0, point);
  const existant = corps[parent];
  corps[parent] = { ...(estDict(existant) ? existant : {}), [champ.slice(point + 1)]: valeur };
}

/** Assistant messages with their reasoning under the engine's field (`reasoning` for vLLM), as the engine sent it back; the list is copied, never edited. */
export function withReplayedReasoningField(
  msgs: unknown[],
  field: "reasoning_content" | "reasoning",
): unknown[] {
  if (field === "reasoning_content") return msgs;
  return msgs.map((m) => {
    const reasoning = roleOf(m) === "assistant" ? reasoningContent(m) : null;
    if (reasoning === null || !estDict(m)) return m;
    const { reasoning_content: _replaced, ...rest } = m;
    return { ...rest, reasoning };
  });
}

/** Corps COMMUN aux moteurs : squelette, cache KV, plafond adapté au n_ctx, kwargs de gabarit (llama.cpp, vLLM, SGLang), sortie comptée à chaque morceau (timings de llama.cpp, usage continu de vLLM et SGLang), épinglage de slot. */
export async function buildLlamaPayload(msgsEntree: unknown[], o: OptionsPayload): Promise<Dict> {
  const msgs = withReplayedReasoningField(
    coalesceTrailingAssistants(ensureUserQuery(msgsEntree)),
    o.replayedReasoningField ?? "reasoning_content",
  );
  const payload: Dict = {
    model: o.targetModel,
    messages: msgs,
    user: String(o.userId),
    stream: true,
    stream_options: o.dialecteEtendu
      ? { include_usage: true, continuous_usage_stats: true }
      : { include_usage: true },
    ...o.samplingParams,
  };
  if (o.llamaNative) {
    applyKvCacheParams(payload);
    payload["timings_per_token"] = true;
    const caps = await engineCaps();
    if (config.LLAMA_RETURN_PROGRESS && caps.payloadReturnProgress) payload["return_progress"] = true;
    const ping = config.LLAMA_SSE_PING_INTERVAL_S;
    if (ping && ping > 0 && caps.payloadSsePing) payload["sse_ping_interval"] = Math.trunc(ping);
    if (o.thinkingMode && config.LLAMA_REASONING_CONTROL && caps.payloadReasoningControl)
      payload["reasoning_control"] = true;
  }
  if (o.champBudget && typeof o.reasoningBudget === "number" && o.reasoningBudget >= 0)
    poserChamp(payload, o.champBudget, Math.trunc(o.reasoningBudget));
  if (o.localLlamacpp) {
    let ctx: number;
    try {
      ctx = await getModelContextSize(o.targetModel);
    } catch {
      ctx = 0;
    }
    clampGenerationBudget(payload, o.samplingParams, o.thinkingMode, ctx || null, {
      uncapOutput: Boolean(o.thinkingMode && LLAMA_THINKING_OUTPUT_UNCAPPED),
    });
  }
  if (o.dialecteEtendu && o.reasoningEffort && EFFORTS_DIALECTE_ETENDU.includes(o.reasoningEffort))
    payload["reasoning_effort"] = o.reasoningEffort;
  if (o.llamaNative || o.dialecteEtendu) {
    const kwargs: Dict = { enable_thinking: Boolean(o.thinkingMode) };
    payload["chat_template_kwargs"] = kwargs;
    if (o.reasoningEffort && o.localLlamacpp) {
      let efforts: string[];
      try {
        efforts = await getReasoningEffortValues(o.targetModel);
      } catch {
        efforts = [];
      }
      if (efforts.includes(o.reasoningEffort)) kwargs["reasoning_effort"] = o.reasoningEffort;
    }
  }
  if (o.llamaNative && msgs.length > 0) {
    const dernier = msgs[msgs.length - 1];
    if (roleOf(dernier) === "assistant" && reasoningContent(dernier) !== null) {
      const c = estDict(dernier) ? dernier["content"] : undefined;
      if (!isEmptyContent(c) && typeof c !== "string")
        throw new Error("the last assistant message holds no text to continue");
      if (typeof c !== "string" || !c.trim()) {
        payload["continue_final_message"] = true;
        payload["add_generation_prompt"] = false;
      }
    }
  }
  if (o.localLlamacpp) {
    const slot = await resolveSlotIdAsync(o.slotKey || o.chatId, {
      avoidOwn: o.slotAvoidOwn ?? false,
      avoid: o.slotAvoid ?? null,
      prefere: o.slotPrefere ?? null,
      surSlot: o.surSlot ?? null,
    });
    if (slot >= 0) payload["id_slot"] = slot;
    else if (LLAMA_FORCE_IDLE_SLOT) payload["id_slot"] = -1;
  }
  return payload;
}

/** Stream error event → `ProviderError` with the `{"error": …}` body the taxonomy reads. */
export function sseError(event: unknown): ProviderError {
  const e = readStreamError(event);
  return providerHttpError(e.status, JSON.stringify({ error: e.fields }), {
    message: `erreur du fournisseur en cours de flux (${e.status}) : ${[...e.text].slice(0, 300).join("")}`,
  });
}

/** A tool call being streamed; `idMoteur`: the id the engine announced (`null` when it gave none). */
interface AppelEnCours {
  id: string;
  idMoteur: string | null;
  type: "function";
  function: { name: string; arguments_parts: string[] };
}

/** Sortie brute de `consumeLlamaSse`, remplie en place (l'appelant voit le partiel même si le flux lève). */
export class SseStreamResult {
  contentParts: string[] = [];
  thinkingParts: string[] = [];
  /** Appels par numéro d'Elpis (ordre d'ouverture) ; `slotParIndex` : appel en cours pour chaque `index` du moteur. */
  toolCallsAcc = new Map<number, AppelEnCours>();
  slotParIndex = new Map<number, number>();
  indexReutilise = false;
  /** The engine's last usage report and timings as sent, forwarded to the loop. */
  usage: Dict = {};
  timings: Dict = {};
  finishReason: string | null = null;
  inThink = false;
  streamPreEmittedThinking = false;
  reroutedThinkChars = 0;
  reroutedThinkWarned = false;
  completionId: string | null = null;
  promptProgress: Dict = {};
  /** Instants (`performance.now()`) : envoi de la requête (posé par l'appelant), premier delta utile, fin du flux. */
  debutMs: number | null = null;
  premierMs: number | null = null;
  finMs: number | null = null;

  content(): string {
    return this.contentParts.join("");
  }

  thinking(): string {
    return this.thinkingParts.join("");
  }

  /** `tool_calls` assemblés (deltas → structure OpenAI), dans l'ordre d'ouverture des appels. */
  builtToolCalls(): Dict[] {
    return [...this.toolCallsAcc.values()].map((acc) => ({
      id: acc.id,
      type: "function",
      function: { name: acc.function.name, arguments: acc.function.arguments_parts.join("") },
    }));
  }

  /** Appel visé par un delta : un nouvel id du moteur portant un nom, sur un index dont l'appel est déjà nommé, ouvre un appel distinct. */
  appelPour(index: number, idMoteur: string, nomDelta: string): [number, AppelEnCours] {
    const slot = this.slotParIndex.get(index);
    const acc = slot === undefined ? undefined : this.toolCallsAcc.get(slot);
    if (slot !== undefined && acc !== undefined) {
      const autreAppel =
        idMoteur !== "" &&
        nomDelta !== "" &&
        acc.function.name !== "" &&
        acc.idMoteur !== null &&
        idMoteur !== acc.idMoteur;
      if (!autreAppel) return [slot, acc];
      this.indexReutilise = true;
    }
    const neuf = this.toolCallsAcc.size;
    const appel: AppelEnCours = {
      id: idMoteur || `call_${neuf}`,
      idMoteur: idMoteur || null,
      type: "function",
      function: { name: "", arguments_parts: [] },
    };
    this.toolCallsAcc.set(neuf, appel);
    this.slotParIndex.set(index, neuf);
    return [neuf, appel];
  }
}

/** Découpeur `<think>` fourni par l'appelant (son état survit d'un morceau à l'autre). */
export interface DecoupeurPensee {
  feed(morceau: string): [string, string][];
  flush(): [string, string][];
  readonly inThink: boolean;
}

/** Ce que la consommation lit d'une réponse en flux. */
export interface FluxSse {
  aiterLines(): AsyncIterable<string>;
  aclose(): Promise<void>;
}

interface OptionsConsommation {
  tagSplitter: DecoupeurPensee;
  reqId: string;
  userId: unknown;
  isCancelled?: (() => boolean) | null;
  signal?: AbortSignal;
  onThinkingToken?: ((t: string) => Promise<void> | void) | null;
  onContentToken?: ((t: string) => Promise<void> | void) | null;
  onToolCallDelta?: ((i: unknown, nom: string, args: string) => Promise<void> | void) | null;
  onPromptProgress?: ((p: Dict) => Promise<void> | void) | null;
  onDecodeProgress?: ((d: DecodeProgress) => Promise<void> | void) | null;
  sink?: SseStreamResult | null;
}

/** Rappel d'affichage ou fermeture : une erreur n'interrompt jamais le flux. */
async function auMieux(fn: () => unknown): Promise<void> {
  try {
    await fn();
  } catch (e) {
    warnThrottled("[llm] stream display callback failed", e);
  }
}

const NO_VALUE = Symbol("no value");
/** An SSE field other than data (`event:`, `id:`, `retry:`, any `name:`): skipped. */
const SSE_FIELD = /^[A-Za-z][A-Za-z_-]*:/u;

/** A call's arguments sent as an object, not as text. */
const OBJECT_ARGUMENTS = /"arguments"\s*:\s*\{/gu;
const EMPTY_OBJECT = /^\{\s*\}$/u;

/** Index just past the JSON object or array that opens at `start`, its strings skipped; -1 when it does not close. */
function closeOf(json: string, start: number): number {
  let depth = 0;
  for (let i = start; i < json.length; i++) {
    const c = json[i];
    if (c === '"') {
      for (i++; i < json.length && json[i] !== '"'; i++) if (json[i] === "\\") i++;
    } else if (c === "{" || c === "[") depth++;
    else if ((c === "}" || c === "]") && --depth === 0) return i + 1;
  }
  return -1;
}

/** `JSON.parse` of `json` where each object sent as a call's arguments is read as the JSON string of its own text (`empty` for an empty object): the call carries the engine's text, digits and key order as sent, for the loop to read or refuse like any arguments text. */
export function parseObjectArgumentsAsText(json: string, empty: string): unknown {
  let out = "";
  let from = 0;
  for (const m of json.matchAll(OBJECT_ARGUMENTS)) {
    const open = m.index + m[0].length - 1;
    if (open < from) continue;
    const end = closeOf(json, open);
    if (end < 0) break;
    const text = json.slice(open, end);
    out += json.slice(from, open) + JSON.stringify(EMPTY_OBJECT.test(text) ? empty : text);
    from = end;
  }
  return JSON.parse(out + json.slice(from)) as unknown;
}

/** The JSON value a line carries, a call's arguments sent as an object read as their text; an `error:` line throws its error; `[DONE]`, comments and other SSE fields carry none, and a data line that does not decode is skipped with a warning. */
function lineValue(line: string): unknown {
  if (!line || line.startsWith(":")) return NO_VALUE;
  if (line.startsWith("error:")) {
    const sent = line.slice(6).trim();
    let value: unknown;
    try {
      value = JSON.parse(sent) as unknown;
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e;
      throw sseError(sent);
    }
    throw sseError(errorOfLine(value));
  }
  let payload = line;
  if (line.startsWith("data:")) payload = line.slice(5).trim();
  else if (SSE_FIELD.test(line)) return NO_VALUE;
  if (!payload || payload === "[DONE]") return NO_VALUE;
  try {
    return parseStoredJson(payload, (text) => parseObjectArgumentsAsText(text, ""));
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    warnThrottled("[llm] stream line is not JSON, skipped", e, log);
    return NO_VALUE;
  }
}

/** Text of a fragment's arguments: text as sent, an object as its JSON text (a long integer with its digits), an empty object as nothing. */
function argumentsText(args: string | Readonly<Dict> | null | undefined): string {
  if (typeof args === "string") return args;
  if (args === null || args === undefined || Object.keys(args).length === 0) return "";
  return stringifyExactInts(args);
}

/** One tool call fragment into its call (state machine of `appelPour`), shown as it arrives. */
async function applyToolFragment(
  r: SseStreamResult,
  fragment: ToolCallFragment,
  o: OptionsConsommation,
): Promise<void> {
  const name = fragment.function?.name ?? "";
  const engineId = fragment.id ?? "";
  const reused = r.indexReutilise;
  const [i, call] = r.appelPour(fragment.index ?? 0, engineId, name);
  if (r.indexReutilise && !reused)
    log.warn(
      `[LLM_REQ ${o.reqId}] le moteur réutilise l'index d'un appel d'outil déjà nommé — appel distinct ouvert ` +
        "(sinon deux appels fusionnés en un nom collé)",
    );
  if (engineId && call.idMoteur === null) call.idMoteur = engineId;
  if (engineId) call.id = engineId;
  const args = argumentsText(fragment.function?.arguments);
  if (name) call.function.name += name;
  if (args) call.function.arguments_parts.push(args);
  const onTool = o.onToolCallDelta;
  if (onTool && (name || args)) await auMieux(() => onTool(i, name, args));
}

/** Content through the `<think>` splitter; thinking in the content after a native reasoning channel goes to the answer (anti-echo guard), traced once past 200 characters. */
async function emitContent(r: SseStreamResult, content: string, o: OptionsConsommation): Promise<void> {
  for (const [genre, segment] of o.tagSplitter.feed(content)) {
    if (genre === "thinking" && r.streamPreEmittedThinking) {
      r.reroutedThinkChars += segment.length;
      if (r.reroutedThinkChars >= 200 && !r.reroutedThinkWarned) {
        r.reroutedThinkWarned = true;
        log.warn(
          `[LLM_REQ ${o.reqId}] garde anti-écho : bloc <think> tardif rerouté en content (≥200 chars cumulés) — ` +
            "possible raisonnement résiduel affiché en réponse.",
        );
      }
      r.contentParts.push(segment);
      if (o.onContentToken) await o.onContentToken(segment);
    } else if (genre === "thinking") {
      r.thinkingParts.push(segment);
      if (o.onThinkingToken) await o.onThinkingToken(segment);
    } else {
      r.contentParts.push(segment);
      if (o.onContentToken) await o.onContentToken(segment);
    }
  }
  r.inThink = o.tagSplitter.inThink;
}

interface StreamState {
  readonly o: OptionsConsommation;
  slotLogged: boolean;
}

/** Usage and timings kept for the end of the stream, and the completion id, from any chunk. */
function readHead(r: SseStreamResult, chunk: ChunkHead): void {
  const usage = reportOf(chunk.usage, "usage");
  if (usage !== undefined) r.usage = usage;
  const timings = reportOf(chunk.timings, "timings");
  if (timings !== undefined) r.timings = timings;
  if (!r.completionId && chunk.id) r.completionId = chunk.id;
}

/** A prompt progress shown when its counts are counts. */
async function showProgress(
  r: SseStreamResult,
  progress: Readonly<Dict>,
  o: OptionsConsommation,
): Promise<void> {
  if (!isShownProgress(progress)) return;
  r.promptProgress = progress;
  const onProgress = o.onPromptProgress;
  if (onProgress) await auMieux(() => onProgress(progress));
}

/** The decode progress a chunk reports, its time measured from the first delta when the engine sends none. */
async function showDecode(r: SseStreamResult, chunk: ChunkHead, o: OptionsConsommation): Promise<void> {
  const onDecode = o.onDecodeProgress;
  if (!onDecode) return;
  const d = readDecodeProgress(
    chunk.timings,
    chunk.usage,
    r.premierMs === null ? null : performance.now() - r.premierMs,
  );
  if (d !== null) await auMieux(() => onDecode(d));
}

/** The first choice of a chunk: the slot logged once, then its reasoning, tool call fragments and content. */
async function readChunk(r: SseStreamResult, chunk: OpenAiChunk, s: StreamState): Promise<void> {
  const choice = chunk.choices?.[0];
  const slot = chunk.id_slot ?? choice?.id_slot;
  if (!s.slotLogged && slot !== undefined) {
    log.info(`[LLM_REQ ${s.o.reqId}] SLOT=${slot} assigné (user=${String(s.o.userId)})`);
    s.slotLogged = true;
  }
  if (choice === undefined) return;
  if (choice.finish_reason) r.finishReason = choice.finish_reason;
  const thinking = choice.delta ? reasoningOf(choice.delta) : "";
  const fragments = choice.delta?.tool_calls ?? [];
  const content = choice.delta?.content ?? "";
  if (r.premierMs === null && (thinking || fragments.length > 0 || content)) r.premierMs = performance.now();
  if (thinking) {
    r.streamPreEmittedThinking = true;
    r.thinkingParts.push(thinking);
    if (s.o.onThinkingToken) await s.o.onThinkingToken(thinking);
  }
  for (const fragment of fragments) await applyToolFragment(r, fragment, s.o);
  if (content) await emitContent(r, content, s.o);
}

/** Consomme le flux SSE de llama-server ou d'un OpenAI-compatible : annulation, usage, raisonnement (`reasoning_content` ou `reasoning`), appels d'outils, contenu. */
export async function consumeLlamaSse(resp: FluxSse, o: OptionsConsommation): Promise<SseStreamResult> {
  const r = o.sink ?? new SseStreamResult();
  const state: StreamState = { o, slotLogged: false };
  for await (const brute of resp.aiterLines()) {
    if ((o.isCancelled && o.isCancelled()) || o.signal?.aborted) {
      log.info(`[LLM_REQ ${o.reqId}] CANCEL mid-stream → fermeture stream`);
      await auMieux(() => resp.aclose());
      throw new CancelledError("User cancelled mid-stream");
    }
    const value = lineValue(brute.trim());
    if (value === NO_VALUE) continue;
    const line = parseOpenAiChunk(value);
    if (line === null) {
      log.debug("[llm] stream value that is not an object, skipped");
      continue;
    }
    if (line.kind === "error") throw sseError(line.error);
    readHead(r, line.chunk);
    if (line.kind === "progress") await showProgress(r, line.progress, o);
    else {
      await readChunk(r, line.chunk, state);
      await showDecode(r, line.chunk, o);
    }
  }
  for (const [genre, segment] of o.tagSplitter.flush()) {
    if (genre === "thinking") {
      r.thinkingParts.push(segment);
      if (o.onThinkingToken) await o.onThinkingToken(segment);
    } else {
      r.contentParts.push(segment);
      if (o.onContentToken) await o.onContentToken(segment);
    }
  }
  r.inThink = o.tagSplitter.inThink;
  finDeFlux(r);
  return r;
}

/** End of the stream: timings and usage report read once (one that does not parse is dropped), the cache read derived from the details or `timings.cache_n` written into the forwarded report, timings measured where the engine sends none (the prefill only for an engine that declares it measurable), the call counted for the current run. */
export function finDeFlux(r: SseStreamResult): void {
  r.timings = readTimings(r.timings);
  const reading = readOpenAiUsage(r.usage, r.timings);
  if (reading === undefined) r.usage = {};
  else if (reading.cacheDerived && reading.usage.cache_read_input_tokens > 0)
    r.usage["cache_read_input_tokens"] = reading.usage.cache_read_input_tokens;
  observerUsage(r.usage);
  r.finMs ??= performance.now();
  if (Object.keys(r.timings).length === 0) {
    const t = timingsMesures(r, moteurSansTimings());
    if (t !== null) r.timings = t;
  }
  try {
    executions().ajouterAppelLlm(r.timings);
  } catch {
    log.debug("[runs] appel LLM non compté");
  }
}

function moteurSansTimings(): boolean {
  try {
    return currentEngine().profil.capacites.timingsMesures;
  } catch (e) {
    warnThrottled("[llm] engine timings capability unreadable", e);
    return false;
  }
}

/** `timings` à la forme de llama.cpp mesurés par Elpis ; prefill (délai du premier delta) seulement si `prefill` et si l'usage rapporte le cache. */
export function timingsMesures(r: SseStreamResult, prefill = true): Dict | null {
  if (r.debutMs === null || r.premierMs === null) return null;
  const reading = readOpenAiUsage(r.usage, r.timings);
  if (reading === undefined) return null;
  const { prompt_tokens: entree, completion_tokens: sortie } = reading.usage;
  if (sortie <= 0 && (!prefill || entree <= 0 || !reading.cacheReported)) return null;
  const fin = r.finMs ?? performance.now();
  const generation: Dict = {
    predicted_n: sortie,
    predicted_ms: Math.round(Math.max(0, fin - r.premierMs) * 10) / 10,
  };
  if (!prefill || !reading.cacheReported) return { ...generation, source: "elpis" };
  const cache = Math.min(entree, reading.usage.cache_read_input_tokens);
  return {
    prompt_n: entree - cache,
    prompt_ms: Math.round(Math.max(0, r.premierMs - r.debutMs) * 10) / 10,
    ...generation,
    cache_n: cache,
    source: "elpis",
  };
}
