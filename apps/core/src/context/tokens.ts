// SPDX-License-Identifier: MIT
/** apps/core/src/context/tokens.ts — SEUL compteur de tokens : exact via la tokenisation du moteur de la cible (selon son profil), repli estimé (chars pondérés, ratio mesuré). */
import { createHash } from "node:crypto";

import { bestEffort, estDict, safeSlice } from "@elpis/common";
import { CHARS_PER_TOKEN, config } from "@elpis/config";
import type { Dict } from "@elpis/common";

import { journal } from "../journal";
import { engineUrlHeaders, llamaPost, loadedRouterModel, monotonic } from "../llm/llama-http";
import { currentEngine } from "../llm/moteurs";
import type { EngineRef } from "../llm/moteurs";
import { surChangementDeModele } from "../llm/registre-caches";
import {
  callArguments,
  callId,
  callName,
  callsOf,
  contentParts,
  isImagePart,
  partText,
  reasoningContent,
  roleOf,
  textContent,
  toolCallsOf,
} from "./history-message";

const log = journal("tokens");

/** Surcoût fixe par message (délimiteurs de rôle du gabarit). */
export const MSG_OVERHEAD_TOKENS = 8;

/** Poids d'un caractère « large » (CJK, kana, hangul, écritures indiennes, thaï, birman, pleine chasse, emoji). */
const WIDE_CHAR_WEIGHT = CHARS_PER_TOKEN;
/** Code points weighted as wide: U+0900–U+109F (Indic, Thai, Burmese), U+1100–U+11FF (Hangul Jamo), U+2E80–U+10FFFF (CJK, kana, fullwidth, emoji, astral). */
const WIDE_CHARS_RE = /[ऀ-႟ᄀ-ᇿ⺀-\u{10ffff}]/gu;
/** True when every code point is below U+0080. */
function estAscii(s: string): boolean {
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 0x7f) return false;
  return true;
}

/** Longueur « équivalent latin » : les caractères non larges comptent 1 chacun (tout caractère hors BMP est large), chaque caractère large `WIDE_CHAR_WEIGHT`. */
export function weightedLen(s: string | null | undefined): number {
  if (!s) return 0;
  if (estAscii(s)) return s.length;
  const larges = s.match(WIDE_CHARS_RE)?.length ?? 0;
  if (larges === 0) return s.length;
  return s.replace(WIDE_CHARS_RE, "").length + Math.round(larges * WIDE_CHAR_WEIGHT);
}

const RATIO_ALPHA = 0.3;
const RATIO_MIN = 1.0;
const RATIO_MAX = 8.0;
/** Ratio chars/token MESURÉ par modèle (EWMA), clé `""` = repli du process. */
export const measuredRatio = new Map<string, number>();

/** Alimente le ratio mesuré depuis une réponse RÉELLE ; une mesure polluée par des images ou hors bornes est ignorée. */
export function noteRealUsage(
  modelId: string | null | undefined,
  promptChars: number,
  promptTokens: number,
  nImages = 0,
): void {
  bestEffort("[context] measured ratio", () => {
    if (!promptTokens || promptTokens <= 0 || promptChars <= 0) return;
    if (Math.trunc(nImages) > 0) return;
    const r = promptChars / promptTokens;
    if (!(r >= RATIO_MIN && r <= RATIO_MAX)) {
      log.debug(
        `ratio mesuré ${r.toFixed(2)} chars/token hors bornes [1.0, 8.0] (modèle ${String(modelId)}) — ignoré`,
      );
      return;
    }
    for (const cle of new Set([modelId || "", ""])) {
      const avant = measuredRatio.get(cle);
      measuredRatio.set(cle, avant === undefined ? r : avant + RATIO_ALPHA * (r - avant));
    }
  });
}

/** Ratio mesuré du modèle ; un modèle nommé jamais mesuré garde l'amorce, un appel sans modèle hérite du repli du process. */
export function measuredCharsPerToken(modelId: string | null = null): number {
  if (modelId) return measuredRatio.get(modelId) ?? CHARS_PER_TOKEN;
  return measuredRatio.get("") ?? CHARS_PER_TOKEN;
}

/** Budget de tokens matérialisé en longueur de chaîne (coupes seulement, jamais une décision). */
export function tokensToChars(nTokens: number, modelId: string | null = null): number {
  return Math.max(0, Math.trunc(nTokens * measuredCharsPerToken(modelId)));
}

/** Variante stable (amorce 3.3) pour les coupes ré-évaluées à chaque tour. */
export function tokensToCharsStable(nTokens: number): number {
  return Math.max(0, Math.trunc(nTokens * CHARS_PER_TOKEN));
}

/** Réflexion rendue au moteur avec un message assistant (`reasoning_content`, SGLang) : comptée comme le contenu. */
function reflexionRenvoyee(m: Dict): string {
  return reasoningContent(m) ?? "";
}

/** Text arguments of a call; an object (older histories) or anything else counts as none. */
function textArguments(tc: unknown): string {
  const args = callArguments(tc);
  return typeof args === "string" ? args : "";
}

/** Number of image parts in a message's content. */
function imagePartCount(m: unknown): number {
  return contentParts(m)?.filter(isImagePart).length ?? 0;
}

/** Chars pondérés comptables (content texte, réflexion rendue, nom et arguments des tool_calls) : numérateur du ratio mesuré. */
export function payloadChars(messages: readonly unknown[] | null | undefined): number {
  let total = 0;
  for (const m of messages ?? []) {
    if (!estDict(m)) continue;
    total += weightedLen(reflexionRenvoyee(m));
    const text = textContent(m);
    if (text !== null) total += weightedLen(text);
    else for (const part of contentParts(m) ?? []) total += weightedLen(partText(part));
    for (const tc of callsOf(m)) total += weightedLen(callName(tc)) + weightedLen(textArguments(tc));
  }
  return total;
}

/** Nombre de blocs image (`image_url` / `image`). */
export function countImageBlocks(messages: readonly unknown[] | null | undefined): number {
  let n = 0;
  for (const m of messages ?? []) n += imagePartCount(m);
  return n;
}

/** Forfait d'un bloc image (`CTX_IMAGE_TOKEN_COST`, plancher 256), relu à l'usage. */
function imageTokenCost(): number {
  return config.CTX_IMAGE_TOKEN_COST;
}

/** `CTX_IMAGE_TOKEN_COST` read once at import, and added to the exact per-message counts stored in the memo (a changed setting applies after a restart there; the estimators read `imageTokenCost()` at each use). */
export const IMAGE_TOKEN_COST = imageTokenCost();

/** Un message estimé au ratio MESURÉ (surcoût fixe et forfait image inclus), sans I/O. */
export function estTokensMessageMeasured(m: Dict, modelId: string | null = null): number {
  const ratio = measuredCharsPerToken(modelId);
  const total = MSG_OVERHEAD_TOKENS + Math.trunc(payloadChars([m]) / ratio);
  const images = imagePartCount(m);
  return images ? total + images * imageTokenCost() : total;
}

/** Part du prompt occupée par les OUTILS (définitions, appels re-soumis, résultats), au ratio mesuré. */
export function toolPromptTokens(
  messages: readonly unknown[] | null | undefined,
  modelId: string | null = null,
  options: { defsTokens?: number | null } = {},
): number {
  const ratio = measuredCharsPerToken(modelId);
  let n = Math.max(0, Math.trunc(options.defsTokens || 0));
  for (const m of messages ?? []) {
    if (!estDict(m)) continue;
    if (roleOf(m) === "tool") n += estTokensMessageMeasured(m, modelId);
    else {
      const calls = callsOf(m);
      if (calls.length) n += Math.trunc(payloadChars([{ tool_calls: calls }]) / ratio);
    }
  }
  return n;
}

/** Somme des estimations mesurées (delta sans I/O du fast-path). */
export function measuredPromptTokens(
  messages: readonly unknown[],
  options: { modelId?: string | null; extraFixed?: number | null } = {},
): number {
  let total = 0;
  for (const m of messages) if (estDict(m)) total += estTokensMessageMeasured(m, options.modelId ?? null);
  return total + Math.max(0, Math.trunc(options.extraFixed || 0));
}

/** Prompt d'une requête prête à partir (messages et définitions d'outils), au ratio mesuré, sans I/O. */
export function measuredRequestTokens(
  messages: readonly unknown[],
  tools: readonly unknown[] | null | undefined,
  modelId: string | null = null,
): number {
  const defs = tools?.length
    ? Math.trunc(weightedLen(JSON.stringify(tools)) / measuredCharsPerToken(modelId))
    : 0;
  return measuredPromptTokens(messages, { modelId, extraFixed: defs });
}

/** Estimation d'un texte brut (chars pondérés / 3.3). */
export function estTokensText(s: string | null | undefined): number {
  return Math.trunc(weightedLen(s) / CHARS_PER_TOKEN);
}

/** Forfait image total (à ajouter aux comptes EXACTS, qui ne voient que le texte). */
export function imageForfaitTokens(messages: readonly unknown[] | null | undefined): number {
  const n = countImageBlocks(messages);
  return n ? n * imageTokenCost() : 0;
}

/** Estimation d'UN message OpenAI complet (texte, réflexion rendue, blocs, forfait image, tool_calls, surcoût). */
export function estTokensMessage(m: Dict): number {
  let total = MSG_OVERHEAD_TOKENS + estTokensText(reflexionRenvoyee(m));
  let cout: number | null = null;
  const text = textContent(m);
  if (text !== null) total += estTokensText(text);
  for (const part of contentParts(m) ?? []) {
    const t = partText(part);
    if (t !== null) total += estTokensText(t);
    else if (isImagePart(part)) {
      cout ??= imageTokenCost();
      total += cout;
    }
  }
  for (const tc of callsOf(m)) total += estTokensText(callName(tc)) + estTokensText(textArguments(tc));
  return total;
}

/** Approximation sans I/O au ratio unifié 3.3 (repli de la pré-porte de compression). */
export function approxPromptTokens(
  messages: readonly unknown[],
  options: { extraFixed?: number | null } = {},
): number {
  let total = 0;
  for (const m of messages) if (estDict(m)) total += estTokensMessage(m);
  return total + Math.max(0, Math.trunc(options.extraFixed || 0));
}

// ── Comptage exact (`/tokenize`, `/apply-template`) ─────────────────────────

export const TOKENIZE_CACHE_MAX = 2048;
/** LRU `(modèle du serveur, sha256[:24] du texte, add_special)` → nombre de tokens. */
export const tokenizeCache = new Map<string, number>();
const TOKENIZE_BACKOFF_S = 3.0;
export const tokenizeDownUntil = new Map<string, number>();
const TOKENIZE_DOWN_ERRORS: ReadonlySet<string> = new Set([
  "ConnectError",
  "ConnectTimeout",
  "RemoteProtocolError",
  "ConnectionRefusedError",
  "ConnectionResetError",
  "OSError",
]);
const TOKENIZE_SLOW_TEXT_CHARS = 20_000;

/** Ouvre le disjoncteur de `/tokenize` si l'échec signe un serveur hors d'état (pas un pool saturé ni un gros texte lent). */
function noteEchecTokenize(r: Dict | null, engine: EngineRef, nbChars: number): void {
  if (r === null || r["_status"] !== 0) return;
  const type = typeof r["error_type"] === "string" ? r["error_type"] : "";
  if (
    TOKENIZE_DOWN_ERRORS.has(type) ||
    ((type === "ReadTimeout" || type === "WriteTimeout") && nbChars <= TOKENIZE_SLOW_TEXT_CHARS)
  )
    tokenizeDownUntil.set(engineUrlHeaders("/tokenize", engine)[0], monotonic() + TOKENIZE_BACKOFF_S);
}

/** Disjoncteur de `/tokenize` ouvert pour ce serveur ? Une résolution en échec vaut « fermé ». */
export function tokenizeBackoffActive(engine: EngineRef | null = null): boolean {
  if (tokenizeDownUntil.size === 0) return false;
  const url = bestEffort("[context] tokenize endpoint", () => engineUrlHeaders("/tokenize", engine)[0]);
  if (url === undefined) return false;
  const jusque = tokenizeDownUntil.get(url);
  return jusque !== undefined && monotonic() < jusque;
}

function cleTokenize(
  texte: string,
  modelId: string | null,
  addSpecial: boolean,
  engine: EngineRef | null,
): string {
  const h = createHash("sha256").update(texte, "utf8").digest("hex").slice(0, 24);
  const mk = engine !== null ? engine.cacheKey(modelId) : modelId || "";
  return JSON.stringify([mk, h, addSpecial]);
}

/** On a llama.cpp router a call that names no model names the LOADED one (never loads one); `null`: none loaded, send nothing. */
async function tokenizeTarget(
  eng: EngineRef,
  modelId: string | null,
): Promise<{ modelId: string | null; query: string } | null> {
  const unchanged = { modelId, query: "" };
  if (modelId || eng.profil.capacites.tokenisation !== "llamacpp") return unchanged;
  const loaded = await loadedRouterModel(eng);
  if (loaded === undefined) return unchanged;
  return loaded === null
    ? null
    : { modelId: loaded.model, query: loaded.autoload ? "?" + loaded.autoload : "" };
}

/** Tokens EXACTS d'un texte (tokenizer du modèle du serveur de la cible), LRU 2048 ; `null` si indisponible. */
export async function countTokensExact(
  text: string,
  modelId: string | null = null,
  options: { timeout?: number; useCache?: boolean; addSpecial?: boolean; signal?: AbortSignal } = {},
): Promise<number | null> {
  options.signal?.throwIfAborted();
  if (!text) return 0;
  const useCache = options.useCache ?? true;
  const addSpecial = options.addSpecial ?? false;
  const eng = currentEngine();
  const forme = eng.profil.capacites.tokenisation;
  const chemin = eng.profil.chemins.tokenisation;
  if (forme === null || chemin === null) return null;
  const target = await tokenizeTarget(eng, modelId);
  if (target === null) return null;
  modelId = target.modelId;
  const cle = useCache ? cleTokenize(text, modelId, addSpecial, eng) : null;
  if (cle !== null) {
    const v = tokenizeCache.get(cle);
    if (v !== undefined) {
      tokenizeCache.delete(cle);
      tokenizeCache.set(cle, v);
      return v;
    }
  }
  if (tokenizeBackoffActive(eng)) return null;
  const corps: Dict =
    forme === "llamacpp"
      ? { content: text, add_special: addSpecial }
      : { prompt: text, add_special_tokens: addSpecial };
  if (modelId && forme === "llamacpp") corps["model"] = modelId;
  const r = await llamaPost(chemin + target.query, corps, options.timeout ?? 5.0, {
    engine: eng,
    signal: options.signal,
  });
  if (r["_status"] !== 200) {
    noteEchecTokenize(r, eng, text.length);
    return null;
  }
  const n = nombreDeJetons(r);
  if (n === null) return null;
  if (cle !== null) {
    tokenizeCache.delete(cle);
    tokenizeCache.set(cle, n);
    while (tokenizeCache.size > TOKENIZE_CACHE_MAX) {
      const ancienne = tokenizeCache.keys().next().value;
      if (ancienne === undefined) break;
      tokenizeCache.delete(ancienne);
    }
  }
  return n;
}

/** Sonde de la tokenisation d'un moteur (démarrage, « Tester ») : statut HTTP et réponse lisible, hors cache ; `null` sans tokenisation. */
export async function sonderTokenisation(engine: EngineRef): Promise<{ statut: number; ok: boolean } | null> {
  const forme = engine.profil.capacites.tokenisation;
  const chemin = engine.profil.chemins.tokenisation;
  if (forme === null || chemin === null) return null;
  const target = await tokenizeTarget(engine, null);
  if (target === null) return null;
  const corps: Dict =
    forme === "llamacpp"
      ? { content: "Elpis", add_special: false }
      : { prompt: "Elpis", add_special_tokens: false };
  if (target.modelId) corps["model"] = target.modelId;
  const r = await llamaPost(chemin + target.query, corps, 8.0, { engine });
  const statut = typeof r["_status"] === "number" ? r["_status"] : 0;
  return { statut, ok: statut === 200 && nombreDeJetons(r) !== null };
}

/** Jetons d'une réponse de tokenisation : `count` (vLLM, SGLang) sinon la longueur de `tokens`. */
function nombreDeJetons(r: Dict): number | null {
  const compte = r["count"];
  if (typeof compte === "number" && Number.isInteger(compte) && compte >= 0) return compte;
  const jetons = r["tokens"];
  return Array.isArray(jetons) ? jetons.length : null;
}

/** Content multimodal aplati en texte pour `/apply-template` (les images ont leur forfait à part). */
export function messagesTextOnly(messages: readonly unknown[]): unknown[] {
  return messages.map((m) => {
    const parts = contentParts(m);
    if (parts === null || !estDict(m)) return m;
    const texts: string[] = [];
    for (const p of parts) {
      const t = partText(p);
      if (t !== null) texts.push(t);
    }
    return { ...m, content: texts.join(" ") };
  });
}

/** Compte EXACT du prompt rendu : un appel `messages` (vLLM, SGLang) ou `/apply-template` puis `/tokenize` (llama.cpp), égal au `prompt_tokens` du moteur. */
export async function countRenderedPromptTokensExact(
  messages: readonly unknown[],
  tools: readonly unknown[] | null = null,
  modelId: string | null = null,
  options: { timeout?: number; signal?: AbortSignal } = {},
): Promise<number | null> {
  if (messages.length === 0) return 0;
  const eng = currentEngine();
  const profil = eng.profil;
  if (profil.capacites.tokenisation === null) return null;
  if (tokenizeBackoffActive(eng)) return null;
  const corps: Dict = { messages: messagesTextOnly(messages) };
  if (tools && tools.length > 0) corps["tools"] = tools;
  const timeout = options.timeout ?? 5.0;
  if (profil.capacites.tokenisationMessages && profil.chemins.tokenisation !== null) {
    if (profil.type === "vllm") corps["add_generation_prompt"] = true;
    const r = await llamaPost(profil.chemins.tokenisation, corps, timeout, {
      engine: eng,
      signal: options.signal,
    });
    if (r["_status"] !== 200) {
      noteEchecTokenize(r, eng, 0);
      return null;
    }
    return nombreDeJetons(r);
  }
  if (profil.chemins.gabarit === null) return null;
  const target = await tokenizeTarget(eng, modelId);
  if (target === null) return null;
  if (target.modelId) corps["model"] = target.modelId;
  const r = await llamaPost(profil.chemins.gabarit + target.query, corps, timeout, {
    engine: eng,
    signal: options.signal,
  });
  if (r["_status"] !== 200) {
    noteEchecTokenize(r, eng, 0);
    return null;
  }
  const prompt = r["prompt"];
  if (typeof prompt !== "string" || !prompt) return null;
  return countTokensExact(prompt, modelId, { timeout, addSpecial: true, signal: options.signal });
}

/** Tâches concurrentes bornées (le `asyncio.Semaphore(8)` des comptages). */
async function enParallele<T, R>(
  elements: readonly T[],
  limite: number,
  fn: (e: T) => Promise<R>,
): Promise<R[]> {
  const sorties: R[] = new Array<R>(elements.length);
  let prochain = 0;
  const ouvrier = async (): Promise<void> => {
    while (prochain < elements.length) {
      const i = prochain++;
      sorties[i] = await fn(elements[i] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limite, elements.length) }, ouvrier));
  return sorties;
}

/** Tokens d'une conversation : rendu exact d'abord, sinon par message (+4 par message) ; `null` dès qu'un message échappe. */
export async function countTokensForMessages(
  messages: readonly unknown[],
  modelId: string | null = null,
  options: { timeout?: number; signal?: AbortSignal } = {},
): Promise<number | null> {
  if (messages.length === 0) return 0;
  const timeout = options.timeout ?? 5.0;
  const signal = options.signal;
  const rendu = await countRenderedPromptTokensExact(messages, null, modelId, { timeout, signal });
  if (typeof rendu === "number" && rendu > 0) return rendu;
  const textes = messages.filter((m) => estDict(m)).map((m) => messageTextForTokenize(m as Dict));
  if (textes.length === 0) return 0;
  if (tokenizeBackoffActive()) return null;
  const comptes = await enParallele(textes, 8, (t) => countTokensExact(t, modelId, { timeout, signal }));
  if (comptes.some((c) => c === null)) return null;
  return (comptes as number[]).reduce((s, c) => s + c + 4, 0);
}

/** Tout le cache de tokenisation, ou les entrées d'un modèle (clé brute ou `<serveur>|<modèle>`). */
export function invalidateTokenizeCache(modelId: string | null = null): void {
  if (modelId === null) {
    tokenizeCache.clear();
    return;
  }
  for (const cle of [...tokenizeCache.keys()]) {
    const [mk] = JSON.parse(cle) as [string];
    if (mk === modelId || mk.endsWith("|" + modelId)) tokenizeCache.delete(cle);
  }
}

// ── Mémo de comptage par message ────────────────────────────────────────────

/** Signature bon marché d'un message (rôle, blocs, taille, empreintes du texte et des tool_calls, modèle). */
function signatureMemo(m: Dict, modelId: string | null): string {
  const c = textContent(m);
  const parts = contentParts(m);
  let taille = 0;
  let blocs = 0;
  let empreinte: string[] = [];
  if (c !== null) {
    [taille, blocs, empreinte] = [c.length, 1, [safeSlice(c, 0, 24), safeSlice(c, -24)]];
  } else if (parts !== null) {
    for (const p of parts) taille += partText(p)?.length ?? 0;
    blocs = parts.length;
    const t0 = parts.map(partText).find((t) => t !== null) ?? "";
    empreinte = [safeSlice(t0, 0, 24), safeSlice(t0, -24)];
  }
  const appels = callsOf(m).map((tc) => {
    const args = textArguments(tc);
    return [callId(tc) ?? "", callName(tc) ?? "", args.length, safeSlice(args, 0, 24), safeSlice(args, -24)];
  });
  return JSON.stringify([
    roleOf(m),
    blocs,
    taille,
    appels.length,
    modelId || "",
    appels,
    empreinte,
    reflexionRenvoyee(m).length,
  ]);
}

/** Memo per message OBJECT (no recyclable address): signature, held content, tokens. */
const memoMessages = new WeakMap<object, [string, unknown, number]>();
const SHORT_TOKEN_MEMO_MAX = 512;
const SHORT_TOKEN_CHARS = 512;
/** Mémo par CONTENU des messages courts sans tool_calls (copies neuves d'un message élagué). */
export const shortTokenMemo = new Map<string, number>();

function memoLookup(m: Dict, modelId: string | null): number | null {
  const ent = memoMessages.get(m);
  if (ent === undefined) return null;
  if (ent[0] !== signatureMemo(m, modelId) || ent[1] !== m["content"]) {
    memoMessages.delete(m);
    return null;
  }
  return ent[2];
}

function shortKey(m: Dict, modelId: string | null): string | null {
  const c = textContent(m);
  if (c === null || c.length > SHORT_TOKEN_CHARS || toolCallsOf(m) !== null) return null;
  return JSON.stringify([modelId || "", roleOf(m), c]);
}

function shortLookup(m: Dict, modelId: string | null): number | null {
  const cle = shortKey(m, modelId);
  if (cle === null) return null;
  const v = shortTokenMemo.get(cle);
  if (v === undefined) return null;
  shortTokenMemo.delete(cle);
  shortTokenMemo.set(cle, v);
  return v;
}

function memoStore(m: Dict, modelId: string | null, tokens: number): void {
  memoMessages.set(m, [signatureMemo(m, modelId), m["content"], tokens]);
  const cle = shortKey(m, modelId);
  if (cle !== null) {
    shortTokenMemo.delete(cle);
    shortTokenMemo.set(cle, tokens);
    while (shortTokenMemo.size > SHORT_TOKEN_MEMO_MAX) {
      const ancienne = shortTokenMemo.keys().next().value;
      if (ancienne === undefined) break;
      shortTokenMemo.delete(ancienne);
    }
  }
}

/** Texte brut d'UN message pour `/tokenize` : rôle, réflexion rendue, contenu texte, nom et arguments des tool_calls. */
export function messageTextForTokenize(m: Dict): string {
  const parts: string[] = [roleOf(m) ?? "", reflexionRenvoyee(m)];
  const text = textContent(m);
  if (text !== null) parts.push(text);
  for (const part of contentParts(m) ?? []) parts.push(partText(part) ?? "");
  for (const tc of callsOf(m)) parts.push(callName(tc) ?? "", textArguments(tc));
  return parts.filter((p) => p).join("\n");
}

/** Tokens PAR MESSAGE (exacts, repli estimé par message). */
export async function countMessagesTokensPerMsg(
  messages: readonly Dict[],
  modelId: string | null = null,
  options: { signal?: AbortSignal } = {},
): Promise<number[]> {
  const [comptes] = await countMessagesTokensPerMsgEx(messages, modelId, options);
  return comptes;
}

/** `[tokens par message, messages en repli estimé]` : mémo par message, `/tokenize` concurrent (8) sur les seuls messages froids. */
export async function countMessagesTokensPerMsgEx(
  messages: readonly Dict[],
  modelId: string | null = null,
  options: { signal?: AbortSignal } = {},
): Promise<[number[], number]> {
  options.signal?.throwIfAborted();
  const textes: (string | null)[] = [];
  const memos: (number | null)[] = [];
  for (const m of messages) {
    const enMemo = memoLookup(m, modelId) ?? shortLookup(m, modelId);
    memos.push(enMemo);
    textes.push(enMemo === null ? messageTextForTokenize(m) : null);
  }
  const aFaire = textes.flatMap((t, i) => (t ? [i] : []));
  const comptes: (number | null)[] = new Array<number | null>(textes.length).fill(null);
  if (aFaire.length > 0) {
    const resultats = await enParallele(aFaire, 8, async (i) => {
      try {
        return await countTokensExact(textes[i] as string, modelId, { timeout: 5.0, signal: options.signal });
      } catch (e) {
        if (options.signal?.aborted) throw e;
        return null;
      }
    });
    aFaire.forEach((i, k) => (comptes[i] = resultats[k] ?? null));
  }
  const sortie: number[] = [];
  let enRepli = 0;
  messages.forEach((m, i) => {
    const memo = memos[i] ?? null;
    if (memo !== null) {
      sortie.push(memo);
      return;
    }
    let n = comptes[i] ?? null;
    if (n === null) {
      sortie.push(estTokensMessageMeasured(m, modelId));
      if (textes[i]) enRepli += 1;
      return;
    }
    n += MSG_OVERHEAD_TOKENS + imagePartCount(m) * IMAGE_TOKEN_COST;
    memoStore(m, modelId, n);
    sortie.push(n);
  });
  return [sortie, enRepli];
}

/** Tokens du schéma JSON des outils : `[total, estimé]` (exact, sinon estimation ; 0 estimé sur exception). */
export async function countToolsTokensEx(
  toolsPayload: readonly unknown[] | null | undefined,
  modelId: string | null = null,
): Promise<[number, boolean]> {
  if (!toolsPayload || toolsPayload.length === 0) return [0, false];
  return (
    (await bestEffort("[context] tools payload tokens", async (): Promise<[number, boolean]> => {
      const tj = JSON.stringify(toolsPayload);
      const tt = await countTokensExact(tj, modelId, { timeout: 5.0 });
      if (tt !== null) return [tt, false];
      return [Math.max(1, estTokensText(tj)), true];
    })) ?? [0, true]
  );
}

surChangementDeModele("tokenize", () => invalidateTokenizeCache());
