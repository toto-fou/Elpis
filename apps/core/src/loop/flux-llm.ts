// SPDX-License-Identifier: MIT
/** apps/core/src/loop/flux-llm.ts — ONE streamed LLM call with `tools[]`: fallbacks without stream then text, resume of a cut stream, reasoning bound, attempts. */
import { randomUUID } from "node:crypto";

import { CHARS_PER_TOKEN, config } from "@elpis/config";
import {
  bestEffort,
  estDict,
  estErreurAnnulation,
  safeSlice,
  warnThrottled,
  trimEndChars,
} from "@elpis/common";
import type { Dict } from "@elpis/common";

import { stripInternalKeys } from "../context/elagage";
import { measuredRequestTokens } from "../context/tokens";

import { currentTarget } from "../llm/cible";
import type { LlmTarget } from "../llm/cible";
import { delais, HTTPStatusError, streamTimeoutForCtx } from "../llm/client-http";
import type { ClientHttp, Delais, ReponseFlux } from "../llm/client-http";
import { anthropicChatWithToolsStream } from "../llm/providers/anthropic";
import { engineCaps } from "../llm/providers/llama-capacites";
import {
  cancelStream,
  conversationId,
  endReasoning,
  hasAliveSignal,
  headersWithConv,
  lookupStreams,
  noteAliveSignal,
  resumeRequest,
} from "../llm/providers/llama-flux";
import { assertToolCallsReadable } from "../llm/providers/openai-chunk-schema";
import {
  buildLlamaPayload,
  consumeLlamaSse,
  parseObjectArgumentsAsText,
  SseStreamResult,
} from "../llm/providers/llamacpp";
import * as oai from "../llm/providers/openai-compat";
import { bornerLongueurALaFenetre } from "../llm/constantes";
import { getModelContextSize } from "../llm/modeles";
import { currentEngine } from "../llm/moteurs";
import {
  continueFinalSupport,
  noteContinueFinalSupport,
  resolveSampling,
  sanitizeReasoningEffort,
} from "../llm/parametres";
import { contentText, textContent } from "../context/history-message";
import { aDialecteEtendu, texteReflexion } from "../llm/profils";
import { noterObservation } from "../llm/sonde-moteur";
import { cacheTrace } from "../llm/usage";
import type { DecodeProgress } from "../llm/usage";
import {
  llmErrorDetail,
  llmErrorIsFatal,
  LLMFailure,
  noteLlmSuccess,
  ProviderRefusal,
  retryPause,
} from "../llm/reprises";
import { journal } from "../journal";
import { sanitizeSchemaForGrammar } from "../tools/mcp/clients";
import {
  extractToolCalls,
  nativeCallArguments,
  recoverToolCallsFromReasoning,
  stripToolCallMarkup,
} from "./analyse-appels";
import { ThinkTagSplitter } from "./balises-flux";
import { coalesceSystemMessages, extractThinking, http4xx } from "./chat-commun";
import { captureLlmExchange } from "./journal-llm";
import { controleRaisonnement } from "./ports";
import { buildContentResumeTail, buildResumeTail } from "./reprise-raisonnement";
import type { FluxCoupe } from "./usage-requete";

const log = journal("boucle.flux-llm");

export type SurTexte = ((t: string) => void | Promise<void>) | null | undefined;
type SurDelta = ((index: unknown, nom: string, args: string) => void | Promise<void>) | null | undefined;

export interface OptionsFlux {
  modelOverride?: string | null;
  userId?: string | null;
  onThinkingToken?: SurTexte;
  onContentToken?: SurTexte;
  onToolCallDelta?: SurDelta;
  onPromptProgress?: ((p: Dict) => void | Promise<void>) | null;
  /** Output so far and decode time of the request, at every chunk that reports them (llama.cpp, vLLM, SGLang). */
  onDecodeProgress?: ((d: DecodeProgress) => void | Promise<void>) | null;
  isCancelled?: (() => boolean) | null;
  signal?: AbortSignal;
  samplingOverride?: Dict | null;
  thinkingMode?: boolean;
  /** Budget de réflexion envoyé à llama.cpp (`thinking_budget_tokens`), pour un appel court qui doit répondre. */
  reasoningBudget?: number | null;
  chatId?: string | null;
  resumeThink?: string | null;
  resumeNativeOk?: boolean;
  resumeContent?: string | null;
  toolChoice?: string;
  /** Profil d'échantillonnage (`chat` pour les appels uniques sans outils, sinon `tools`/`thinking`). */
  samplingTask?: string;
  slotAvoidOwn?: boolean;
  /** Affinité de slot llama.cpp : clé hachée (défaut : le chatId), slots à éviter, slot préféré (le dernier de l'appelant), observateur du slot retenu. */
  slotKey?: string | null;
  slotAvoid?: (() => Iterable<number>) | null;
  slotPrefere?: (() => number | null) | null;
  surSlot?: ((slot: number) => void) | null;
  /** Reçoit ce que le flux a vu d'une requête annulée (usage, `timings` par jeton de llama.cpp, progression du préremplissage) : sa consommation n'est pas perdue. */
  surFluxCoupe?: ((f: FluxCoupe) => void) | null;
}

/** Tâches détachées (arrêt d'un flux, capture du trafic LLM), gardées jusqu'à leur fin. */
const TACHES_DETACHEES = new Set<Promise<unknown>>();

function detacher(p: Promise<unknown>): void {
  const t = p
    .catch((e: unknown) => {
      if (!estErreurAnnulation(e)) warnThrottled("[loop] detached task", e);
    })
    .finally(() => TACHES_DETACHEES.delete(t));
  TACHES_DETACHEES.add(t);
}

/** Racine du serveur à partir de l'URL de complétion (suffixes les plus longs d'abord). */
export function endpointBase(url: string | null | undefined): string {
  const u = trimEndChars(url || "", "/");
  for (const suffixe of ["/v1/chat/completions", "/chat/completions", "/v1/completions", "/v1"])
    if (u.endsWith(suffixe)) return u.slice(0, -suffixe.length);
  return u;
}

function baseDe(target: LlmTarget): string {
  return endpointBase(target.baseUrl || config.LLAMA_URL);
}

/** Demande au moteur d'arrêter la session, sans attendre (le tour se déroule déjà). */
function fireCancelStream(client: ClientHttp, target: LlmTarget, convId: string, model: string): void {
  if (!convId) return;
  detacher(cancelStream(client, baseDe(target), convId, model, { headers: oai.headers(target) }));
}

/** Budget de réflexion de l'interface (E24) reporté sur la boucle : borné à 512–131 072, puis au plafond de génération. */
export function budgetReflexionInterface(
  payload: Dict,
  samplingOverride: Dict | null | undefined,
): number | null {
  const b = estDict(samplingOverride) ? samplingOverride["thinking_budget_tokens"] : undefined;
  if (typeof b !== "number" && typeof b !== "boolean") return null;
  const n = Math.trunc(Number(b));
  if (!(n > 0)) return null;
  let budget = Math.min(Math.max(n, 512), 131072);
  const plafond = payload["max_tokens"];
  if (typeof plafond === "number" && Number.isInteger(plafond) && plafond > 0)
    budget = Math.min(budget, plafond);
  return budget;
}

/** Seuil de fermeture du raisonnement en caractères (0 = jamais) : budget souple, budget de l'interface en réflexion quand le moteur ne le reçoit pas, ou 80 % du plafond de génération. */
export function reasoningCapChars(
  payload: Dict,
  o: { thinkingMode?: boolean; samplingOverride?: Dict | null } = {},
): number {
  const caps: number[] = [];
  const souple = Math.trunc(Number(config.LLAMA_REASONING_SOFT_BUDGET_TOKENS) || 0);
  if (souple > 0) caps.push(souple);
  if (o.thinkingMode && payload["thinking_budget_tokens"] === undefined) {
    const ui = budgetReflexionInterface(payload, o.samplingOverride);
    if (ui !== null) caps.push(ui);
  }
  const mt = payload["max_tokens"];
  if (typeof mt === "number" && Number.isInteger(mt) && mt > 0) caps.push(Math.trunc(mt * 0.8));
  if (!caps.length) return 0;
  return Math.trunc(Math.min(...caps) * CHARS_PER_TOKEN);
}

function publishCompletion(
  inner: SurTexte,
  sse: SseStreamResult,
  chatId: string | null,
  model: string,
): SurTexte {
  let fait = false;
  return async (segment: string) => {
    if (inner) await inner(segment);
    if (fait || !chatId || !sse.completionId) return;
    fait = true;
    try {
      controleRaisonnement().noteCompletion(chatId, sse.completionId, model, currentEngine().key);
    } catch (e) {
      log.debug(`reasoning_control.note: ${String(e)}`);
    }
  };
}

function reasoningGuard(
  inner: SurTexte,
  capChars: number,
  sse: SseStreamResult,
  client: ClientHttp,
  target: LlmTarget,
  model: string,
  reqId: string,
): SurTexte {
  let vus = 0;
  let declenche = false;
  return async (segment: string) => {
    if (inner) await inner(segment);
    if (declenche) return;
    vus += (segment || "").length;
    if (vus < capChars || !sse.completionId) return;
    declenche = true;
    log.warn(
      `[LLM_REQ ${reqId}] reasoning past the threshold (~${vus} characters) → closing requested from ` +
        "the engine (the model moves on to the answer; nothing is truncated)",
    );
    detacher(endReasoning(client, baseDe(target), sse.completionId, model, { headers: oai.headers(target) }));
  };
}

/** Rappel qui saute les `already` premiers unités UTF-16 déjà reçues par le client (reprise rejouée depuis le début). */
export function skipping(cb: SurTexte, already: number): SurTexte {
  let reste = Math.max(0, Math.trunc(already));
  return async (segment: string) => {
    if (reste > 0) {
      const n = Math.min(reste, segment.length);
      reste -= n;
      segment = segment.slice(n);
      if (!segment) return;
    }
    if (cb) await cb(segment);
  };
}

/** Reprise coupée à son tour : chaque canal de `previous` garde le plus long des deux textes (en place). */
export function keepResumedText(previous: SseStreamResult | null, fresh: SseStreamResult | null): void {
  if (previous === null || fresh === null) return;
  for (const canal of ["contentParts", "thinkingParts"] as const) {
    const ancien = previous[canal];
    const neuf = fresh[canal];
    if (!neuf.length) continue;
    if (neuf.join("").length > ancien.join("").length) ancien.splice(0, ancien.length, ...neuf);
  }
}

interface ContexteReprise {
  reqId: string;
  userId: unknown;
  previous: SseStreamResult;
  isCancelled: (() => boolean) | null | undefined;
  signal: AbortSignal | undefined;
  onThinkingToken: SurTexte;
  onContentToken: SurTexte;
  onDecodeProgress: OptionsFlux["onDecodeProgress"];
  streamTimeout: Delais | null;
}

/** Reprend un flux coupé par le TRANSPORT depuis le tampon du moteur ; `null` si ce n'est pas possible. */
async function resumeCutStream(
  client: ClientHttp,
  target: LlmTarget,
  convId: string,
  model: string,
  err: unknown,
  c: ContexteReprise,
): Promise<SseStreamResult | null> {
  if (!convId || estErreurAnnulation(err) || err instanceof HTTPStatusError) return null;
  const base = baseDe(target);
  const entetes = oai.headers(target);
  const vivants = await lookupStreams(client, base, [convId], model, { headers: entetes });
  const ligne = vivants.get(convId);
  const nom = err instanceof Error ? err.name : typeof err;
  if (!ligne) {
    log.info(
      `[LLM_REQ ${c.reqId}] stream cut (${nom}) and no resumable session — falling back to the partial`,
    );
    return null;
  }
  log.warn(
    `[LLM_REQ ${c.reqId}] stream cut (${nom}) → RESUME from the engine's buffer (${String(ligne["total_bytes"])} ` +
      `bytes already produced, done=${String(ligne["is_done"])})`,
  );
  const vusContenu = c.previous.contentParts.join("").length;
  const vusPensee = c.previous.thinkingParts.join("").length;
  const fresh = new SseStreamResult();
  try {
    const r2 = await resumeRequest(client, base, convId, model, 0, c.streamTimeout, {
      headers: entetes,
      signal: c.signal,
    });
    try {
      if (r2.statusCode !== 200) return null;
      await consumeLlamaSse(r2, {
        tagSplitter: new ThinkTagSplitter(),
        reqId: c.reqId,
        userId: c.userId,
        isCancelled: c.isCancelled,
        signal: c.signal,
        onThinkingToken: skipping(c.onThinkingToken, vusPensee),
        onContentToken: skipping(c.onContentToken, vusContenu),
        onToolCallDelta: null,
        onDecodeProgress: c.onDecodeProgress ?? null,
        sink: fresh,
      });
    } finally {
      await r2.aclose();
    }
  } catch (e2) {
    if (estErreurAnnulation(e2)) throw e2;
    log.warn(
      `[LLM_REQ ${c.reqId}] stream resume impossible (${safeSlice(String(e2), 0, 150)}) — falling back to the partial`,
    );
    keepResumedText(c.previous, fresh);
    return null;
  }
  log.info(
    `[LLM_REQ ${c.reqId}] resume succeeded: ${fresh.content().length} characters in total (${vusContenu} already read)`,
  );
  return fresh;
}

/** The reply of an engine as a plain object; any other value fails the fallback step. */
function replyOf(data: unknown): Dict {
  if (!estDict(data)) throw new TypeError("the engine reply is not an object");
  return data;
}

/** The first choice of a non-stream reply, `{}` when it has none; a `choices` that is not a list fails the step. */
function firstChoice(reply: Dict): Dict {
  const choices = reply["choices"];
  if (choices === undefined || choices === null || (Array.isArray(choices) && choices.length === 0))
    return {};
  if (!Array.isArray(choices)) throw new TypeError("choices is not a list");
  return replyOf(choices[0]);
}

/** The `message` of a choice, the original object (it is returned to the loop), `{}` when absent. */
function messageOf(choice: Dict): Dict {
  const message = choice["message"];
  return estDict(message) ? message : {};
}

/** Repli d'un 500 sur flux + outils : sans flux avec outils, puis sans outils et appels lus dans le texte. */
async function repli500(
  client: ClientHttp,
  url: string,
  entetes: Record<string, string>,
  payload: Dict,
  o: OptionsFlux,
): Promise<Dict> {
  log.info("[tools_stream] 500 on stream+tools → non-streaming fallback with tools");
  const fb: Dict = { ...payload, stream: false };
  delete fb["thinking"];
  try {
    const r = await client.post(url, { json: fb, headers: entetes, signal: o.signal });
    r.raiseForStatus();
    const data = replyOf(r.json((text) => parseObjectArgumentsAsText(text, "{}")));
    const msg = messageOf(firstChoice(data));
    assertToolCallsReadable(msg["tool_calls"]);
    let rc = texteReflexion(msg).trim();
    if (rc && (typeof msg["reasoning_content"] !== "string" || msg["reasoning_content"] === ""))
      msg["reasoning_content"] = rc;
    let ct = contentText(msg["content"]).trim();
    if (!rc) {
      [rc, ct] = extractThinking(ct);
      if (rc) {
        msg["content"] = ct;
        msg["reasoning_content"] = rc;
      }
    }
    if (rc && o.onThinkingToken) {
      const points = Array.from(rc);
      for (let i = 0; i < points.length; i += 40) await o.onThinkingToken(points.slice(i, i + 40).join(""));
    }
    return data;
  } catch (fbErr) {
    if (estErreurAnnulation(fbErr)) throw fbErr;
    log.warn(
      `[tools_stream] Non-stream fallback failed too (${safeSlice(String(fbErr), 0, 200)}) → retry ` +
        "WITHOUT tools, manual parsing",
    );
  }
  const sansOutils: Dict = Object.fromEntries(
    Object.entries(payload).filter(([k]) => k !== "tools" && k !== "tool_choice"),
  );
  sansOutils["stream"] = false;
  delete sansOutils["thinking"];
  try {
    const r = await client.post(url, { json: sansOutils, headers: entetes, signal: o.signal });
    r.raiseForStatus();
    const data = replyOf(r.json());
    const choix = firstChoice(data);
    const texte = contentText(messageOf(choix)["content"]);
    const longueur = choix["finish_reason"] === "length";
    const usage = data["usage"] ?? {};
    const timings = data["timings"] ?? {};
    const appels =
      Array.isArray(payload["tools"]) && payload["tools"].length > 0 ? extractToolCalls(texte) : null;
    if (appels) {
      const propre = stripToolCallMarkup(texte);
      return {
        choices: [
          {
            finish_reason: longueur ? "length" : "tool_calls",
            message: {
              role: "assistant",
              content: propre || null,
              tool_calls: appels.map(([nom, args], i) => ({
                id: `call_${i}`,
                type: "function",
                function: { name: nom, arguments: nativeCallArguments(args) },
              })),
            },
          },
        ],
        usage,
        timings,
      };
    }
    return {
      choices: [
        { finish_reason: longueur ? "length" : "stop", message: { role: "assistant", content: texte } },
      ],
      usage,
      timings,
    };
  } catch (ntErr) {
    if (!estErreurAnnulation(ntErr))
      log.error(`[tools_stream] Fallback without tools failed too: ${safeSlice(String(ntErr), 0, 200)}`);
    throw ntErr;
  }
}

/** Outils normalisés par liste du run (fixe pendant le run) : 2 ms par requête à 45 outils évités. */
const OUTILS_ENVOI = new WeakMap<readonly unknown[], Dict[]>();

/** Définitions d'outils normalisées pour la grammaire de llama.cpp, triées par nom (préfixe KV stable). */
function outilsPourEnvoi(toolsPayload: readonly unknown[]): Dict[] {
  const memo = OUTILS_ENVOI.get(toolsPayload);
  if (memo && memo.length === toolsPayload.length) return [...memo];
  const normalises = toolsPayload.map((t) => {
    const fn = estDict(t) ? (estDict(t["function"]) ? t["function"] : t["function"] || {}) : {};
    const params = estDict(fn) ? fn["parameters"] : undefined;
    if (estDict(t) && estDict(fn) && estDict(params))
      return { ...t, function: { ...fn, parameters: sanitizeSchemaForGrammar(params) } };
    return t as Dict;
  });
  const nom = (t: unknown): string => {
    const fn = estDict(t) ? t["function"] : null;
    const name = estDict(fn) ? fn["name"] : null;
    return typeof name === "string" ? name : "";
  };
  const tries = normalises
    .map((t, i) => [t, i] as const)
    .sort(([a, i], [b, j]) => {
      const [x, y] = [nom(a), nom(b)];
      return x < y ? -1 : x > y ? 1 : i - j;
    })
    .map(([t]) => t);
  OUTILS_ENVOI.set(toolsPayload, tries);
  return [...tries];
}

async function auMieux(etiquette: string, fn: () => unknown): Promise<void> {
  try {
    await fn();
  } catch (e) {
    log.debug(`${etiquette}: ${String(e)}`);
  }
}

/** `POST /v1/chat/completions` en flux avec `tools[]` ; réponse au format OpenAI non streamé (`choices[0].message`, `usage`, `timings`). */
export async function llamaChatWithToolsStream(
  messages: readonly unknown[],
  toolsPayload: readonly unknown[] | null,
  o: OptionsFlux = {},
): Promise<Dict> {
  const userId = o.userId ?? "guest";
  const toolChoice = o.toolChoice ?? "auto";
  const resumeNativeOk = o.resumeNativeOk ?? true;
  const thinkingMode = o.thinkingMode ?? false;
  const chatId = o.chatId ?? null;
  const target = currentTarget();
  const llamaNative = target.providerType === "llamacpp";
  const llamacppSrv = target.isLlamacpp;
  const targetModel = o.modelOverride || target.model || config.LLAMA_MODEL;
  const msgs = coalesceSystemMessages(stripInternalKeys([...messages]));

  const reqId = randomUUID().replace(/-/gu, "").slice(0, 8);
  if (target.wire === "anthropic") {
    const call = {
      reqId,
      userId,
      chatId,
      model: targetModel,
      path: "tools",
      requestPayload: {
        model: targetModel,
        messages: msgs.map((m) => (estDict(m) ? { ...m, reasoning_content: undefined } : m)),
        tools: toolsPayload ?? [],
      },
    };
    const reply = anthropicChatWithToolsStream(coalesceSystemMessages([...messages]), toolsPayload ?? [], {
      target,
      model: targetModel,
      onThinkingToken: o.onThinkingToken ?? null,
      onContentToken: o.onContentToken ?? null,
      onToolCallDelta: o.onToolCallDelta ?? null,
      isCancelled: o.isCancelled ?? null,
      samplingOverride: o.samplingOverride,
      thinkingMode,
      chatId,
      signal: o.signal,
    } as Parameters<typeof anthropicChatWithToolsStream>[2]);
    try {
      const res = await reply;
      const choice = (res["choices"] as Dict[])[0]!;
      const message = choice["message"] as Dict;
      const { usage, timings } = res;
      log.info(`[LLM_REQ ${reqId}] END_TOOLS user=${userId} ${cacheTrace(usage, timings)}`);
      detacher(
        captureLlmExchange({
          ...call,
          content: message["content"] as string | null,
          toolCalls: (message["tool_calls"] as unknown[] | undefined) ?? [],
          usage,
          timings,
          finishReason: choice["finish_reason"] as string,
        }),
      );
      return res;
    } catch (e) {
      if (!estErreurAnnulation(e) && !o.signal?.aborted)
        detacher(
          captureLlmExchange({ ...call, status: "error", error: safeSlice(llmErrorDetail(e), 0, 1000) }),
        );
      throw e;
    }
  }

  const promptChars = msgs.reduce<number>((n, m) => {
    return n + (textContent(m)?.length ?? 0);
  }, 0);
  log.info(
    `[LLM_REQ ${reqId}] START_TOOLS user=${userId} model=${targetModel} ${toolsPayload?.length ? `n_tools=${toolsPayload.length}` : "(no tools)"} msgs=${msgs.length} prompt_chars=${promptChars}`,
  );

  const samplingParams = llamacppSrv
    ? await resolveSampling(
        targetModel,
        thinkingMode ? "thinking" : (o.samplingTask ?? "tools"),
        o.samplingOverride ?? null,
      )
    : oai.remoteSampling(o.samplingOverride, target);

  const [client, reqUrl, entetesCible] = oai.endpoint(target);
  let reqHeaders = entetesCible;
  let convId = "";
  if (llamaNative && config.LLAMA_RESUMABLE_STREAM && chatId) {
    if ((await engineCaps("", { engine: currentEngine() })).resumableStream) {
      convId = conversationId(userId, chatId);
      reqHeaders = headersWithConv(reqHeaders, convId);
    }
  }

  const champBudget = target.profil.dialecte.champBudget;
  const budgetNatif =
    champBudget !== null &&
    (!llamaNative ||
      !toolsPayload?.length ||
      (await engineCaps("", { engine: currentEngine() })).payloadBudgetAvecOutils);

  let resumeNative = false;
  if (o.resumeThink !== null && o.resumeThink !== undefined && llamacppSrv)
    resumeNative = Boolean(resumeNativeOk && continueFinalSupport(targetModel) !== false);

  // Une longueur demandée plus grande que la place libre partirait en refus « contexte dépassé » (SGLang, vLLM) : elle est réduite à l'envoi.
  const bornerALaFenetre = async (p: Dict): Promise<void> => {
    const ctx = (await bestEffort("[loop] model context size", () => getModelContextSize(targetModel))) ?? 0;
    const m = Array.isArray(p["messages"]) ? (p["messages"] as unknown[]) : [];
    const outils = Array.isArray(p["tools"]) ? (p["tools"] as unknown[]) : null;
    for (const b of bornerLongueurALaFenetre(p, ctx, measuredRequestTokens(m, outils, targetModel)))
      log.info(`[LLM_REQ ${reqId}] ${b.cle} lowered from ${b.demandee} to ${b.envoyee} (window ${ctx})`);
  };

  const construire = async (nativeResume: boolean): Promise<Dict> => {
    let m: unknown[] = msgs;
    let tm = thinkingMode;
    let drapeaux: Dict = {};
    if (o.resumeContent !== null && o.resumeContent !== undefined) {
      const [queue, d] = buildContentResumeTail(o.resumeContent);
      m = [...msgs, ...queue];
      drapeaux = d;
    } else if (o.resumeThink !== null && o.resumeThink !== undefined) {
      const [queue, d] = buildResumeTail(o.resumeThink, { native: nativeResume });
      m = [...msgs, ...queue];
      drapeaux = d;
      if (!nativeResume) tm = false;
    }
    const p = await buildLlamaPayload(m, {
      targetModel,
      userId,
      samplingParams,
      llamaNative,
      localLlamacpp: llamacppSrv,
      dialecteEtendu: aDialecteEtendu(target.providerType),
      thinkingMode: tm,
      chatId,
      reasoningEffort: sanitizeReasoningEffort(o.samplingOverride),
      replayedReasoningField: target.profil.dialecte.replayedReasoningField,
      reasoningBudget:
        o.reasoningBudget ?? (tm && budgetNatif ? budgetReflexionInterface({}, o.samplingOverride) : null),
      champBudget,
      slotAvoidOwn: o.slotAvoidOwn ?? false,
      slotKey: o.slotKey ?? null,
      slotAvoid: o.slotAvoid ?? null,
      slotPrefere: o.slotPrefere ?? null,
      surSlot: o.surSlot ?? null,
    });
    Object.assign(p, drapeaux);
    if (toolsPayload && toolsPayload.length) {
      p["tools"] = outilsPourEnvoi(toolsPayload);
      p["tool_choice"] = toolChoice === "auto" || toolChoice === "none" ? toolChoice : "auto";
    }
    await bornerALaFenetre(p);
    oai.sanitizePayload(p, target);
    return p;
  };

  let payload = await construire(resumeNative);

  let streamTo: Delais | null = null;
  if (llamacppSrv) {
    streamTo =
      (await bestEffort("[loop] stream timeout", async (): Promise<Delais | null> => {
        if (hasAliveSignal(targetModel)) {
          const readS = Math.max(60.0, 4.0 * Number(config.LLAMA_SSE_PING_INTERVAL_S || 15));
          return delais(config.LLAMA_TIMEOUT_SEC, { connect: 15.0, read: readS });
        }
        const cand = streamTimeoutForCtx(await getModelContextSize(targetModel));
        return (cand.read ?? 0) > Number(config.LLAMA_TIMEOUT_SEC) ? cand : null;
      })) ?? null;
  }

  const retries = Number(config.LLAMA_RETRIES);
  let lastErr: unknown = null;
  let fluxVu: SseStreamResult | null = null;
  for (let attempt = 0; attempt < retries + 1; attempt++) {
    let contentParts: string[] = [];
    let thinkingParts: string[] = [];
    let toolCallsAcc: SseStreamResult["toolCallsAcc"] = new Map();
    let usage: Dict = {};
    let timings: Dict = {};
    try {
      o.signal?.throwIfAborted();
      const debutMs = performance.now();
      const resp: ReponseFlux = await client.stream("POST", reqUrl, {
        json: payload,
        headers: reqHeaders,
        ...(streamTo !== null ? { timeout: streamTo } : {}),
        signal: o.signal,
      });
      let sse = new SseStreamResult();
      sse.debutMs = debutMs;
      fluxVu = sse;
      try {
        if (resp.statusCode >= 400) await auMieux("error body read", () => resp.aread());
        if (resp.statusCode === 500) return await repli500(client, reqUrl, reqHeaders, payload, o);
        if (resp.statusCode >= 400) resp.raiseForStatus();
        sse.contentParts = contentParts;
        sse.thinkingParts = thinkingParts;
        sse.toolCallsAcc = toolCallsAcc;
        let thinkCb: SurTexte = o.onThinkingToken;
        if (llamaNative && payload["reasoning_control"] === true)
          thinkCb = publishCompletion(thinkCb, sse, chatId, targetModel);
        const cap = reasoningCapChars(payload, {
          thinkingMode,
          samplingOverride: o.samplingOverride ?? null,
        });
        if (cap > 0 && llamacppSrv)
          thinkCb = reasoningGuard(thinkCb, cap, sse, client, target, targetModel, reqId);
        try {
          sse = await consumeLlamaSse(resp, {
            tagSplitter: new ThinkTagSplitter(),
            reqId,
            userId,
            isCancelled: o.isCancelled ?? null,
            signal: o.signal,
            onThinkingToken: thinkCb ?? null,
            onContentToken: o.onContentToken ?? null,
            onToolCallDelta: o.onToolCallDelta ?? null,
            onPromptProgress: o.onPromptProgress ?? null,
            onDecodeProgress: o.onDecodeProgress ?? null,
            sink: sse,
          });
        } catch (coupure) {
          if (estErreurAnnulation(coupure)) throw coupure;
          const reprise = await resumeCutStream(client, target, convId, targetModel, coupure, {
            reqId,
            userId,
            previous: sse,
            isCancelled: o.isCancelled,
            signal: o.signal,
            onThinkingToken: o.onThinkingToken,
            onContentToken: o.onContentToken,
            onDecodeProgress: o.onDecodeProgress,
            streamTimeout: streamTo,
          });
          if (reprise === null) throw coupure;
          sse = reprise;
          fluxVu = sse;
          contentParts = sse.contentParts;
          thinkingParts = sse.thinkingParts;
          toolCallsAcc = sse.toolCallsAcc;
        } finally {
          if (chatId && payload["reasoning_control"] === true)
            await auMieux("reasoning_control.clear", () => controleRaisonnement().clearCompletion(chatId));
        }
      } finally {
        await resp.aclose();
      }

      if (Object.keys(sse.promptProgress).length) noteAliveSignal(targetModel);
      contentParts = sse.contentParts;
      thinkingParts = sse.thinkingParts;
      toolCallsAcc = sse.toolCallsAcc;
      usage = sse.usage;
      timings = sse.timings;
      let finishReason = sse.finishReason ?? "";
      if (finishReason === "content_filter") throw new ProviderRefusal();
      const preEmis = sse.streamPreEmittedThinking;

      let builtTcs: Dict[] = sse.builtToolCalls();
      const finalContent = contentParts.join("");
      const silentCut = finishReason === "";
      const tronque = finishReason === "length" || silentCut;
      if (toolsPayload?.length && !builtTcs.length && !finalContent.trim() && !tronque) {
        const connus = new Set<string>();
        for (const t of toolsPayload ?? []) {
          const fn = estDict(t) ? t["function"] || {} : {};
          const nom = estDict(fn) ? fn["name"] : null;
          if (typeof nom === "string" && nom) connus.add(nom);
        }
        const recuperes = recoverToolCallsFromReasoning(thinkingParts.join(""), connus.size ? connus : null);
        if (recuperes.length) {
          builtTcs = recuperes;
          finishReason = "tool_calls";
          log.warn(
            `[LLM_REQ ${reqId}] ${builtTcs.length} tool call(s) recovered from the reasoning (native ` +
              "tool_calls channel missed — thinking model)",
          );
        } else if (thinkingParts.join("").trim()) noterObservation(currentEngine(), "outils_avales");
      }
      log.info(
        `[LLM_REQ ${reqId}] END_TOOLS user=${userId} n_tool_calls=${builtTcs.length} content_chars=${finalContent.length} finish=${finishReason || "stop"} ${cacheTrace(usage, timings)}`,
      );
      if (silentCut && !builtTcs.length && !finalContent.trim() && !thinkingParts.join("").trim())
        throw new Error("SSE stream ended without finish_reason (0 token)");
      if (silentCut && builtTcs.length) {
        log.warn(
          `[LLM_REQ ${reqId}] stream cut while emitting ${builtTcs.length} tool_call(s) — arguments ` +
            "incomplete, dropped; the turn falls back to the partial.",
        );
        builtTcs = [];
      }
      const fr = finishReason ? finishReason : builtTcs.length ? "tool_calls" : silentCut ? "length" : "stop";
      detacher(
        captureLlmExchange({
          reqId,
          userId,
          chatId,
          model: targetModel,
          path: "tools",
          requestPayload: payload,
          content: finalContent,
          toolCalls: builtTcs,
          usage,
          timings,
          finishReason: fr,
          status: "ok",
        }),
      );
      if (
        (o.resumeContent !== null && o.resumeContent !== undefined) ||
        (o.resumeThink !== null && o.resumeThink !== undefined && resumeNative)
      )
        noteContinueFinalSupport(targetModel, true);
      await auMieux("note_llm_success", () => noteLlmSuccess());
      return {
        choices: [
          {
            finish_reason: fr,
            message: {
              role: "assistant",
              content: finalContent || null,
              tool_calls: builtTcs.length ? builtTcs : null,
            },
          },
        ],
        usage,
        timings,
        reasoning_channel_native: Boolean(preEmis),
        ...(sse.inThink ? { in_think: true } : {}),
        ...(silentCut ? { partial: true } : {}),
      };
    } catch (e) {
      if (estErreurAnnulation(e) || o.signal?.aborted) {
        fireCancelStream(client, target, convId, targetModel);
        const vu = fluxVu;
        if (vu !== null)
          o.surFluxCoupe?.({ usage: vu.usage, timings: vu.timings, progression: vu.promptProgress });
        throw e;
      }
      lastErr = e;
      log.warn(
        `[LLM_REQ ${reqId}] tools_stream attempt ${attempt + 1} failed: ${safeSlice(String(e), 0, 200)}`,
      );
      if (
        !(e instanceof ProviderRefusal) &&
        (contentParts.length || thinkingParts.length || toolCallsAcc.size)
      ) {
        log.warn(
          `[LLM_REQ ${reqId}] tools_stream interrupted after partial emission — no retry, returning the partial.`,
        );
        if (!(e instanceof HTTPStatusError)) fireCancelStream(client, target, convId, targetModel);
        detacher(
          captureLlmExchange({
            reqId,
            userId,
            chatId,
            model: targetModel,
            path: "tools",
            requestPayload: payload,
            content: contentParts.join(""),
            usage,
            timings,
            finishReason: "partial",
            status: "partial",
            error: safeSlice(String(e instanceof Error ? e.message : e), 0, 500),
          }),
        );
        return {
          choices: [
            {
              finish_reason: "length",
              message: { role: "assistant", content: contentParts.join("") || null, tool_calls: null },
            },
          ],
          usage,
          timings,
          partial: true,
        };
      }
      if (llmErrorIsFatal(e)) {
        if (o.resumeContent !== null && o.resumeContent !== undefined && http4xx(e)) {
          noteContinueFinalSupport(targetModel, false);
          log.warn(`[LLM_REQ ${reqId}] continue_final_message refused — prose resume abandoned`);
          break;
        }
        if (o.resumeThink !== null && o.resumeThink !== undefined && resumeNative && http4xx(e)) {
          noteContinueFinalSupport(targetModel, false);
          log.warn(`[LLM_REQ ${reqId}] continue_final_message refused → falling back to <think> prefill`);
          resumeNative = false;
          payload = await construire(false);
          continue;
        }
        log.warn(
          `[LLM_REQ ${reqId}] non-retryable error (${safeSlice(String(e), 0, 150)}) — giving up at once`,
        );
        break;
      }
      if (attempt < retries)
        await retryPause(e, attempt, {
          isCancelled: o.isCancelled ?? null,
          label: "tools_stream",
          signal: o.signal,
        });
    }
  }
  detacher(
    captureLlmExchange({
      reqId,
      userId,
      chatId,
      model: targetModel,
      path: "tools",
      requestPayload: payload,
      content: "",
      status: "error",
      error: safeSlice(llmErrorDetail(lastErr), 0, 1000),
    }),
  );
  throw new LLMFailure(lastErr, { attempts: llmErrorIsFatal(lastErr) ? 1 : retries + 1 });
}
