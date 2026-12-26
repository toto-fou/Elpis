// SPDX-License-Identifier: MIT
/** apps/core/src/context/elagage.ts — réduction du contexte : marques d'élagage, vision, émission, hygiène, budget dur. */
import { createHash } from "node:crypto";

import {
  safeSlice,
  suffixSignatureJson,
  utf8Lossy,
  estDict,
  bestEffort,
  parseJsonLongInts,
  stringifyExactInts,
} from "@elpis/common";
import { config } from "@elpis/config";
import { contenuElide } from "@elpis/mcp-tools";
import type { Dict } from "@elpis/common";

import { journal } from "../journal";
import { currentTarget } from "../llm/cible";
import { toolPolicy } from "../tools/categories";
import { BUDGET } from "./budget";
import {
  callArguments,
  callFunction,
  callId,
  callName,
  callsOf,
  callType,
  contentParts,
  hasFlag,
  isEmptyContent,
  isImageUrlPart,
  reasoningContent,
  resultId,
  resultName,
  roleOf,
  textContent,
  toolCallsOf,
} from "./history-message";
import type { HistoryMessage } from "./history-message";
import { countMessagesTokensPerMsg, measuredPromptTokens, tokensToCharsStable } from "./tokens";

const log = journal("uvicorn.error");

/** Length, 48 first and 48 last code points of a text: prune keys are stored in chats (`ctx_pruned_keys`), so they keep counting code points. */
function keyEdges(s: string): { length: number; head: string; tail: string } {
  if (!/[\uD800-\uDFFF]/.test(s)) return { length: s.length, head: s.slice(0, 48), tail: s.slice(-48) };
  const pts = Array.from(s);
  return { length: pts.length, head: pts.slice(0, 48).join(""), tail: pts.slice(-48).join("") };
}

/** JSON of a history text without throwing, an integer beyond 2^53 as a `bigint`: `{ok: false}` for a text that is not JSON or that `parseJsonLongInts` cannot read exactly, which the model reads as written. */
export function chargerJson(texte: string): { ok: true; valeur: unknown } | { ok: false } {
  try {
    return { ok: true, valeur: parseJsonLongInts(texte) };
  } catch (e) {
    if (!(e instanceof SyntaxError || e instanceof RangeError)) throw e;
    return { ok: false };
  }
}

/** `content` coupé à ≤ `limit` chars en gardant tête (≈70 %) et queue, coupes sur un saut de ligne proche. */
export function truncateHeadTail(content: string, limit: number, reason = "tool history compaction"): string {
  const markerReserve = `\n…[${content.length} chars omitted — ${reason}]…\n`.length;
  const eff = Math.max(2, limit - markerReserve);
  const headBudget = Math.max(1, Math.trunc(eff * BUDGET.headSplit));
  const tailBudget = Math.max(1, eff - headBudget);
  let head = safeSlice(content, 0, headBudget);
  let tail = safeSlice(content, Math.max(0, content.length - tailBudget));
  let nl = head.lastIndexOf("\n");
  if (nl > headBudget * 0.5) head = head.slice(0, nl);
  nl = tail.indexOf("\n");
  if (nl >= 0 && nl < tailBudget * 0.5) tail = tail.slice(nl + 1);
  const omitted = content.length - head.length - tail.length;
  return `${head}\n…[${omitted} chars omitted — ${reason}]…\n${tail}`;
}

/** Fixed marker: still recognised (histories, vectors), no longer emitted. */
export const PRUNE_CLEARED_MARKER = "[Old tool output cleared — use session_search to retrieve it]";
const MARQUEUR_TETE = "[Old tool output cleared";
const MARQUEUR_QUEUE = "use session_search to retrieve it]";
/** A loaded procedure stays readable until compaction; script outputs and file reads are pruned like any tool output. */
const PRUNE_PROTECTED_TOOLS: ReadonlySet<string> = new Set(["skill_get"]);
const ARG_PRINCIPAL = [
  "path",
  "file_path",
  "filepath",
  "file",
  "url",
  "command",
  "cmd",
  "query",
  "pattern",
  "name",
];
const FAITS_NUMERIQUES: readonly [string, string][] = [
  ["returncode", "exit="],
  ["exit_code", "exit="],
  ["matches", " matches"],
  ["count", "count="],
  ["total", "total="],
  ["total_lines", "lines="],
];
const FAITS_LISTES = ["matches", "results", "hits", "entries", "files", "items"];
/** Seuil (caractères) au-delà duquel les arguments d'un appel d'écriture ancien sont condensés. */
const ARGS_ELISION_MIN_CHARS = 2_000;
const ARGS_CLE_PREFIXE = "@args|";
const ARGS_GARDES = new Set([
  "path",
  "file_path",
  "action",
  "mode",
  "encoding",
  "position",
  "flags",
  "format",
]);
const ARGS_CHAMP_MIN = 80;

/** Vrai pour un marqueur d'élagage, fixe ou condensé. */
export function estMarqueurElague(c: unknown): boolean {
  return (
    typeof c === "string" && c.startsWith(MARQUEUR_TETE) && c.endsWith(MARQUEUR_QUEUE) && !c.includes("\n")
  );
}

/** Clé d'élagage d'arguments (préfixe `@args|`), à part des sorties dans le décompte affiché. */
export function estCleArguments(k: unknown): boolean {
  return typeof k === "string" && k.startsWith(ARGS_CLE_PREFIXE);
}

function enLigne(v: string, n: number): string {
  const s = v.trim().split(/\s+/).join(" ");
  return s.length > n ? `${safeSlice(s, 0, n)}…` : s;
}

function argumentsDict(appel: unknown): HistoryMessage | null {
  const raw = callArguments(appel);
  if (typeof raw !== "string") return raw;
  if (!raw.trimStart().startsWith("{")) return null;
  const lu = chargerJson(raw);
  return lu.ok && estDict(lu.valeur) ? lu.valeur : null;
}

function nombre(v: unknown): string | null {
  return typeof v === "bigint" || (typeof v === "number" && Number.isFinite(v)) ? String(v) : null;
}

/** An `error` field of a tool output that reports an error: anything but `null`, `false`, `0`, `""`, `[]` or `{}`. */
function reportsError(err: unknown): boolean {
  if (err === undefined || err === null || err === false || err === 0 || err === "") return false;
  if (Array.isArray(err)) return err.length > 0;
  return !estDict(err) || Object.keys(err).length > 0;
}

/** Statut et faits triviaux d'une sortie : JSON (`ok`, `error`, code retour, nombre de résultats) ou texte brut. */
function statutEtFaits(content: string): [string, string[]] {
  const corps = sansJalonHarnais(content);
  const debut = corps.trimStart();
  const lu = debut.startsWith("{") ? chargerJson(corps) : ({ ok: false } as const);
  if (!lu.ok || !estDict(lu.valeur))
    return [/^(error|erreur|traceback|exception)\b/i.test(debut) ? "error" : "ok", []];
  const d = lu.valeur;
  const err = d["error"];
  const echec =
    d["ok"] === false ||
    d["is_error"] === true ||
    d["isError"] === true ||
    (d["ok"] !== true && reportsError(err));
  const faits: string[] = [];
  if (echec && typeof err === "string" && err.trim()) faits.push(`error=${enLigne(err, 60)}`);
  const rendus = new Set<string>();
  for (const [cle, rendu] of FAITS_NUMERIQUES) {
    const n = nombre(d[cle]);
    if (n === null || rendus.has(rendu)) continue;
    rendus.add(rendu);
    faits.push(rendu.startsWith(" ") ? n + rendu : rendu + n);
  }
  for (const cle of FAITS_LISTES) {
    const v = d[cle];
    if (Array.isArray(v)) faits.push(`${v.length} ${cle}`);
  }
  return [echec ? "error" : "ok", faits.slice(0, 2)];
}

const condenses = new WeakMap<object, string>();

/** Marqueur d'une ligne (anglais) : outil, ok/error, argument principal, taille, 1-2 faits ; stable pour une même sortie. */
export function condensePrunedOutput(content: string, appel: unknown): string {
  const name = callName(appel);
  const [statut, faits] = statutEtFaits(content);
  const parts = [`${name?.trim() ? enLigne(name, 60) : "tool"} ${statut}`];
  const args = argumentsDict(appel);
  const cle = args
    ? ARG_PRINCIPAL.find((k) => typeof args[k] === "string" && (args[k] as string).trim())
    : undefined;
  if (args && cle) parts.push(`${cle}=${enLigne(args[cle] as string, 80)}`);
  parts.push(`${content.length} chars`, ...faits);
  return `${MARQUEUR_TETE}: ${parts.join(", ")} — ${MARQUEUR_QUEUE}`;
}

/** Condensé d'un `role:tool` d'après l'appel qui le précède (mémo par message). */
function marqueurDe(m: Dict, appel: unknown): string {
  const deja = condenses.get(m);
  if (deja !== undefined) return deja;
  const marqueur = condensePrunedOutput(m["content"] as string, appel);
  condenses.set(m, marqueur);
  return marqueur;
}

/** Clé d'élagage des arguments d'un appel : id | longueur | 48 premiers | 48 derniers ; `null` sous le seuil ou sans id. */
export function argsPruneKey(tc: unknown): string | null {
  const id = callId(tc);
  const args = callArguments(tc);
  if (id === null || typeof args !== "string" || args.length <= ARGS_ELISION_MIN_CHARS) return null;
  const { length, head, tail } = keyEdges(args);
  if (length <= ARGS_ELISION_MIN_CHARS) return null;
  return `${ARGS_CLE_PREFIXE}${id}|${length}|${head}|${tail}`;
}

function eliderChamps(d: Dict): void {
  for (const k of Object.keys(d)) {
    const v = d[k];
    if (typeof v === "string" && !ARGS_GARDES.has(k) && v.length > ARGS_CHAMP_MIN) d[k] = contenuElide(v);
    else if (Array.isArray(v)) for (const e of v) if (estDict(e)) eliderChamps(e);
  }
}

const argsCondenses = new WeakMap<object, string>();

/** Arguments condensés (JSON valide, mêmes clés) : chaque long champ de contenu devient taille + sha256 court. */
export function condenseWriteArguments(args: string): string {
  const lu = chargerJson(args);
  if (!lu.ok || !estDict(lu.valeur)) return JSON.stringify({ content: contenuElide(args) });
  eliderChamps(lu.valeur);
  return stringifyExactInts(lu.valeur);
}

/** tool_calls dont les arguments marqués sont condensés ; le tableau d'origine si rien ne change. */
function eliderAppels(tcs: readonly unknown[], ks: ReadonlySet<string>): readonly unknown[] {
  let change = false;
  const out = tcs.map((tc) => {
    const k = argsPruneKey(tc);
    if (k === null || !ks.has(k)) return tc;
    const fn = callFunction(tc);
    const args = callArguments(tc);
    if (!estDict(tc) || fn === null || typeof args !== "string") return tc;
    let condense = argsCondenses.get(fn);
    if (condense === undefined) {
      condense = condenseWriteArguments(args);
      argsCondenses.set(fn, condense);
    }
    change = true;
    return { ...tc, function: { ...fn, arguments: condense } };
  });
  return change ? out : tcs;
}

/** Politique `prune` d'un outil (registre), vide si illisible. */
export function politiqueElagage(toolName: string): string {
  return bestEffort("[context] prune policy", () => toolPolicy(toolName).prune ?? "") ?? "";
}

function estOutilEcriture(nom: unknown): boolean {
  if (typeof nom !== "string" || !nom) return false;
  const prune = politiqueElagage(nom);
  return prune === "diff" || (!prune && (nom === "edit_file" || nom === "write_file"));
}

/** Identité stable d'un tool_result : id | longueur | 48 premiers | 48 derniers points de code. */
export function pruneKey(m: HistoryMessage): string | null {
  const text = textContent(m);
  if (!text) return null;
  const c = sansJalonHarnais(text);
  if (!c) return null;
  const { length, head, tail } = keyEdges(c);
  return `${resultId(m) ?? ""}|${length}|${head}|${tail}`;
}

/** Contenu d'une question augmenté d'un suffixe réservé au modèle ; mêmes octets à l'injection et au rejeu. */
export function mergeUserSuffix(content: unknown, suffix: string): unknown {
  if (Array.isArray(content)) return [...content, { type: "text", text: suffix }];
  const txt = typeof content === "string" ? content : "";
  return txt.trim() ? `${txt}\n\n${suffix}` : suffix;
}

/** Rang de la question + empreinte sha1 (16 hex) de son contenu. */
export function userSuffixSig(index: number, content: unknown): string {
  const raw = typeof content === "string" ? content : suffixSignatureJson(content);
  return `${Math.trunc(index)}:${createHash("sha1").update(utf8Lossy(raw)).digest("hex").slice(0, 16)}`;
}

/** Message de contrôle injecté mi-tour (`_ephemeral`), jamais persisté ni compté comme un tour. */
export function isEphemeral(m: unknown): boolean {
  return hasFlag(m, "_ephemeral");
}

export function ephemeral(role: string, content: string): Dict {
  return { role, content, _ephemeral: true };
}

/** Résultat d'outil sans la ligne `<harness_status>` que la boucle peut lui avoir ajoutée en queue (réflexion rendue au moteur) : sa clé d'élagage et son statut restent ceux du résultat. */
export function sansJalonHarnais(content: string): string {
  if (!content.endsWith("</harness_status>")) return content;
  const debut = content.lastIndexOf("<harness_status>");
  if (debut === 0) return "";
  return debut > 1 && content.slice(debut - 2, debut) === "\n\n" ? content.slice(0, debut - 2) : content;
}

function aCleInterne(m: Dict): boolean {
  return Object.keys(m).some((k) => k.startsWith("_"));
}

function clesInternes(m: Dict): Dict {
  return Object.fromEntries(Object.entries(m).filter(([k]) => k.startsWith("_")));
}

/** Copie sans les clés du harnais (`_…`) ; les messages sans telle clé passent par référence. */
export function stripInternalKeys(messages: readonly unknown[] | null | undefined): unknown[] {
  return (messages ?? []).map((m) =>
    estDict(m) && aCleInterne(m)
      ? Object.fromEntries(Object.entries(m).filter(([k]) => !k.startsWith("_")))
      : m,
  );
}

function versEnsemble(keys: Iterable<string> | null | undefined): ReadonlySet<string> {
  return keys instanceof Set ? keys : new Set(keys ?? []);
}

/** Appel (tool_call) de chaque id, mis à jour au fil des messages : un `role:tool` voit l'appel qui le précède. */
export class AppelsParId {
  private readonly appels = new Map<string, unknown>();

  noter(m: unknown): void {
    if (roleOf(m) !== "assistant") return;
    for (const tc of callsOf(m)) {
      const id = callId(tc);
      if (id !== null) this.appels.set(id, tc);
    }
  }

  marqueur(m: Dict): string {
    const id = resultId(m);
    return marqueurDe(m, id === null ? undefined : this.appels.get(id));
  }
}

/** Vue modèle (copie, stockage intact) : sorties marquées → condensé d'une ligne, arguments d'écriture marqués → condensé. */
export function applyPruneMarks(messages: unknown[], keys: Iterable<string> | null | undefined): unknown[] {
  const ks = versEnsemble(keys);
  if (!ks.size) return messages;
  const appels = new AppelsParId();
  return messages.map((m) => {
    if (!estDict(m)) return m;
    appels.noter(m);
    const role = roleOf(m);
    if (role === "tool") {
      const text = textContent(m);
      const marked = text !== null && !estMarqueurElague(text) && ks.has(pruneKey(m) ?? "\0");
      return marked ? { ...m, content: appels.marqueur(m) } : m;
    }
    const calls = role === "assistant" ? toolCallsOf(m) : null;
    if (!Array.isArray(calls)) return m;
    const elides = eliderAppels(calls, ks);
    return elides !== calls ? { ...m, tool_calls: elides } : m;
  });
}

/** Outputs to clear: all those beyond the `protect` most recent tokens if the gain reaches `minGain`; a batch of parallel calls is never cut. */
function choisirSorties(
  candidates: readonly number[],
  toks: readonly number[],
  lots: readonly number[],
  protect: number,
  minGain: number,
): number[] {
  let acc = 0;
  let gain = 0;
  let lotProtege: number | null = null;
  const pris: number[] = [];
  candidates.forEach((i, k) => {
    acc += toks[k]!;
    if (acc <= protect || lots[k] === lotProtege) {
      lotProtege = lots[k]!;
      return;
    }
    pris.push(i);
    gain += toks[k]!;
  });
  return pris.length && gain >= minGain ? pris : [];
}

/** The Claude API bills a changed prefix again, and drops the thinking after it: its history is rewritten rarely, and much at once. */
function paidPrefix(): boolean {
  return currentTarget().wire === "anthropic";
}

const PRUNE_FROM_RATIO = 0.8;

/** Pruning may run: at once on a local engine, near the compaction threshold on the Claude API. */
export function pruneDue(promptTokens: number, triggerTokens: number): boolean {
  return !paidPrefix() || promptTokens >= triggerTokens * PRUNE_FROM_RATIO;
}

/** Sélection des sorties d'outils et des arguments d'écriture à marquer (unités tokens, 2 derniers tours et sorties protégées exclus). */
export async function selectPruneKeys(
  workingMessages: readonly unknown[],
  options: {
    ctxSize: number | null | undefined;
    modelId?: string | null;
    alreadyMarked?: Iterable<string> | null;
    /** Compaction threshold: on the Claude API, what is kept and the least gain are shares of it. */
    triggerTokens?: number;
    signal?: AbortSignal | undefined;
  },
): Promise<string[]> {
  const ctxSize = (paidPrefix() && options.triggerTokens) || options.ctxSize;
  if (!ctxSize || ctxSize <= 0 || !workingMessages.length) return [];
  const marked = versEnsemble(options.alreadyMarked);
  if (config.PRUNE_ENABLED === false) return [];
  let protect = config.PRUNE_PROTECT_TOKENS;
  let minGain = config.PRUNE_MIN_TOKENS;
  if (protect <= 0) protect = Math.trunc(ctxSize * 0.2);
  if (minGain <= 0) minGain = Math.min(paidPrefix() ? Infinity : 20_000, Math.trunc(ctxSize * 0.1));

  const turnIdx: number[] = [];
  let turns = 0;
  let prevWasTool = false;
  const toolNameById = new Map<string, string>();
  const lotIdx: number[] = [];
  let appelCourant = -1;
  let lastSummaryI = -1;
  workingMessages.forEach((m, i) => {
    const role = roleOf(m);
    const calls = role === "assistant" ? toolCallsOf(m) : null;
    if (role === "user") {
      if (!isEphemeral(m)) turns++;
      prevWasTool = false;
    } else if (role === "assistant") {
      if (calls !== null) {
        turns++;
        for (const tc of calls === "malformed" ? [] : calls) {
          const id = callId(tc);
          const name = callName(tc);
          if (id !== null && name !== null) toolNameById.set(id, name);
        }
      } else if (!prevWasTool) turns++;
      prevWasTool = false;
    } else if (role === "tool") {
      prevWasTool = true;
    } else if (role === "system") {
      if (textContent(m)?.includes("[COMPRESSED_SUMMARY_V1]")) lastSummaryI = i;
    }
    if (role === "user" || role === "assistant") appelCourant = calls !== null ? i : -1;
    turnIdx.push(turns);
    lotIdx.push(role === "tool" && appelCourant >= 0 ? appelCourant : -1 - i);
  });
  const totalTurns = turns;

  const toolIndices: number[] = [];
  workingMessages.forEach((m, i) => {
    if (roleOf(m) === "tool" && textContent(m) !== null) toolIndices.push(i);
  });
  const contenu = (i: number): string => textContent(workingMessages[i]) ?? "";
  const dejaMarquee = (i: number): boolean =>
    estMarqueurElague(contenu(i)) ||
    (marked.size > 0 && marked.has(pruneKey(workingMessages[i] as Dict) ?? "\0"));
  let protectedDesktop = -1;
  for (const i of [...toolIndices].reverse()) {
    if (contenu(i).includes('"elements"') && !dejaMarquee(i)) {
      protectedDesktop = i;
      break;
    }
  }

  const candidates: number[] = [];
  const lots: number[] = [];
  for (const i of [...toolIndices].reverse()) {
    if (i <= lastSummaryI) break;
    if (dejaMarquee(i)) continue;
    const m = workingMessages[i] as Dict;
    if (turnIdx[i]! > totalTurns - 2) continue;
    if (i === protectedDesktop) continue;
    const id = resultId(m);
    const name = (id === null ? undefined : toolNameById.get(id)) ?? "";
    if (PRUNE_PROTECTED_TOOLS.has(name)) continue;
    candidates.push(i);
    lots.push(lotIdx[i]!);
  }
  const appels = appelsAEliderDe(workingMessages, turnIdx, totalTurns - 2, lastSummaryI, marked);
  if (!candidates.length && !appels.length) return [];

  const perTok = await countMessagesTokensPerMsg(
    [
      ...candidates.map((i) => workingMessages[i] as Dict),
      ...appels.map(([, args]) => ({ role: "assistant", content: args })),
    ],
    options.modelId ?? null,
    { signal: options.signal },
  );
  options.signal?.throwIfAborted();
  const toMark = choisirSorties(candidates, perTok.slice(0, candidates.length), lots, protect, minGain);
  const gainArgs = perTok.slice(candidates.length).reduce((a, b) => a + b, 0);
  if (!toMark.length && (!appels.length || gainArgs < minGain)) return [];
  const marquees = new Set(toMark);
  const aGarder = new Set<string>();
  for (const i of toolIndices) {
    if (marquees.has(i)) continue;
    const m = workingMessages[i] as Dict;
    if (estMarqueurElague(contenu(i))) continue;
    const k = pruneKey(m);
    if (k !== null && !(marked.size && marked.has(k))) aGarder.add(k);
  }
  const keys: string[] = [];
  for (const i of toMark) {
    const k = pruneKey(workingMessages[i] as Dict);
    if (k !== null && !aGarder.has(k)) keys.push(k);
  }
  for (const [k] of appels) if (!keys.includes(k)) keys.push(k);
  return keys;
}

/** Appels d'écriture aux arguments volumineux non encore marqués, après le dernier résumé et hors des tours protégés : `[clé, arguments]`. */
function appelsAEliderDe(
  messages: readonly unknown[],
  turnIdx: readonly number[],
  dernierTour: number,
  frontiere: number,
  marked: ReadonlySet<string>,
): [string, string][] {
  const out: [string, string][] = [];
  for (let i = messages.length - 1; i > frontiere; i--) {
    const m = messages[i];
    const calls = roleOf(m) === "assistant" ? toolCallsOf(m) : null;
    if (!Array.isArray(calls) || turnIdx[i]! > dernierTour) continue;
    calls.forEach((tc) => {
      const k = argsPruneKey(tc);
      const args = callArguments(tc);
      if (k !== null && typeof args === "string" && !marked.has(k) && estOutilEcriture(callName(tc)))
        out.push([k, args]);
    });
  }
  return out;
}

const VISION_FRAME_PLACEHOLDER = "[previous image elided to save context — look at it again if you need it]";

function imagesOf(m: unknown): number {
  return contentParts(m)?.filter(isImageUrlPart).length ?? 0;
}

/** Images gardées par la boucle : élaguées au-delà de `VISION_SEUIL`, jusqu'à `VISION_KEEP` (le préfixe ne bouge qu'une capture sur quatre). */
export const VISION_KEEP = 2;
export const VISION_SEUIL = 5;
/** On the Claude API; above 20 images per request, it also refuses the large ones. */
const VISION_SEUIL_CLAUDE = 16;

/** Images beyond which the loop clears the oldest, for the current engine. */
export function visionLimit(): number {
  return paidPrefix() ? VISION_SEUIL_CLAUDE : VISION_SEUIL;
}

/** Copy where, beyond `seuil` images, only the last `keep` stay, and those the model has not seen yet; the others become a short text. Cleared by fixed steps: a longer replayed history keeps the same prefix. */
export function pruneOldVisionFrames(messages: unknown[], keep = 2, seuil = keep): unknown[] {
  const limit = Math.max(0, keep, seuil);
  const kept0 = Math.max(0, keep);
  const counts = messages.map(imagesOf);
  const total = counts.reduce((a, b) => a + b, 0);
  if (total <= limit) return messages;
  const step = limit + 1 - kept0;
  let excess = Math.floor((total - kept0) / step) * step;
  const imgIdx = [...counts.keys()].filter((i) => counts[i]! > 0);
  const toStrip = new Set<number>();
  const answered = messages.findLastIndex((m) => estDict(m) && m["role"] === "assistant");
  const unseen = answered < 0 || keep <= 0 ? 0 : imgIdx.filter((i) => i > answered).length;
  for (const i of imgIdx.slice(0, Math.max(0, imgIdx.length - Math.max(kept0, unseen)))) {
    if (excess <= 0) break;
    toStrip.add(i);
    excess -= counts[i]!;
  }
  if (!toStrip.size) return messages;
  return messages.map((m, i) => {
    if (!toStrip.has(i)) return m;
    const parts = contentParts(m);
    if (parts === null || !estDict(m)) return m;
    const kept: unknown[] = [];
    let stripped = false;
    for (const b of parts) {
      if (isImageUrlPart(b)) {
        stripped = true;
        continue;
      }
      kept.push(b);
    }
    if (stripped) kept.push({ type: "text", text: VISION_FRAME_PLACEHOLDER });
    return { ...m, content: kept };
  });
}

/** Balises que seul le harnais écrit (jalons, brief, règles et messages du parent d'un enfant, annonces, tâches ouvertes, événements de job et de routine, bloc `<task>`, notes de sites, mémoire) rendues inertes dans un texte tiers. */
export function neutraliserBalisesHarnais(texte: string): string {
  return texte.replace(
    /<(\/?\s*(?:harness_status|task_context|interrupted_subagents|todo_status|job_event|routine_event|subagent_rules|parent_instruction|ax_site_notes|memory_recall|memory_update|date_update|task(?:_meta|_result)?))(?=[\s>/]|$)/giu,
    "&lt;$1",
  );
}

const CADRE_TACHE =
  /^(<task id="[^"<>\n]*" state="[^"<>\n]*">\n<task_meta>[^<>\n]*<\/task_meta>\n<task_result>\n)([\s\S]*)(\n<\/task_result>\n<\/task>)$/u;
const CADRE_FIN_FOND = /^(<job_event [^<>\n]*>\n[^<>\n]*\n)([\s\S]*)(\n<\/job_event>)$/u;

/** Balises du harnais inertes dans un résultat, sauf le cadre que le harnais vient de bâtir pour tout ce résultat : bloc de `task`, fin d'un enfant en fond rendue par `task_wait` / `task_status`. */
export function neutraliserResultat(outil: string, texte: string): string {
  const fond = outil === "task_wait" || outil === "task_status" ? CADRE_FIN_FOND.exec(texte) : null;
  if (fond) return fond[1]! + neutraliserResultat("task", fond[2]!) + fond[3]!;
  const tache = outil === "task" ? CADRE_TACHE.exec(texte) : null;
  return tache
    ? tache[1]! + neutraliserBalisesHarnais(tache[2]!) + tache[3]!
    : neutraliserBalisesHarnais(texte);
}

/** Whether a call's arguments are JSON text, even one whose integers cannot all be read exactly. */
function argumentsValides(args: string): boolean {
  try {
    JSON.parse(args);
    return true;
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    return false;
  }
}

/** Hygiène structurelle : tool_calls réparés, résultats orphelins ou en double retirés, appels sans réponse retirés, ancre `user`. */
export function sanitizeMessageHistory(messages: unknown[]): unknown[] {
  if (!messages.length) return messages;
  let out: unknown[] = [];
  const openIds = new Set<string>();
  const seenIds = new Set<string>();
  const anonOpen: string[] = [];
  const maxToolContent = tokensToCharsStable(BUDGET.sanitizeToolMaxTokens);
  for (const m of messages) {
    if (!estDict(m)) continue;
    const role = roleOf(m);
    const calls = role === "assistant" ? toolCallsOf(m) : null;
    if (calls !== null) {
      const tcs: Dict[] = [];
      for (const tc of calls === "malformed" ? [] : calls) {
        const fn = callFunction(tc);
        const name = callName(tc);
        if (!estDict(tc) || fn === null || name === null) continue;
        const args = fn["arguments"];
        const argsText = estDict(args)
          ? stringifyExactInts(args)
          : typeof args === "string" && argumentsValides(args)
            ? args
            : "{}";
        let key = callId(tc);
        let id: unknown = tc["id"];
        if (key === null) {
          key = `hist_${out.length}_${tcs.length}`;
          id = key;
          anonOpen.push(key);
        }
        tcs.push({ id, type: callType(tc) ?? "function", function: { name, arguments: argsText } });
        openIds.add(key);
        seenIds.add(key);
      }
      const nm: Dict = clesInternes(m);
      const reasoning = reasoningContent(m);
      if (reasoning !== null) nm["reasoning_content"] = reasoning;
      Object.assign(nm, { role: "assistant", content: m["content"] ?? null });
      if (tcs.length) nm["tool_calls"] = tcs;
      else if (isEmptyContent(nm["content"])) nm["content"] = "";
      out.push(nm);
    } else if (role === "tool") {
      let key = resultId(m);
      let id: unknown = m["tool_call_id"];
      if (key !== null && seenIds.has(key) && !openIds.has(key)) continue;
      if (key === null || !openIds.has(key)) {
        while (anonOpen.length && !openIds.has(anonOpen[0]!)) anonOpen.shift();
        const anon = anonOpen.shift();
        if (anon === undefined) continue;
        key = anon;
        id = anon;
      }
      let content = m["content"] ?? null;
      if (typeof content === "string" && content.length > maxToolContent) {
        content = truncateHeadTail(content, maxToolContent, "oversized tool result");
      }
      const nt: Dict = clesInternes(m);
      const name = resultName(m);
      if (name !== null) nt["name"] = name;
      Object.assign(nt, { role: "tool", tool_call_id: id, content });
      out.push(nt);
      openIds.delete(key);
    } else out.push(m);
  }
  if (openIds.size) out = dropUnansweredCalls(out, openIds);
  return ensureUserAnchor(out);
}

/** Retire des assistants les tool_calls restés sans résultat (OpenAI et Anthropic répondent 400 sinon). */
function dropUnansweredCalls(out: unknown[], unanswered: ReadonlySet<string>): unknown[] {
  return out.map((m) => {
    const calls = roleOf(m) === "assistant" ? toolCallsOf(m) : null;
    if (!estDict(m) || !Array.isArray(calls)) return m;
    const kept = calls.filter((tc) => {
      const id = callId(tc);
      return id === null || !unanswered.has(id);
    });
    if (kept.length === calls.length) return m;
    const nm: Dict = Object.fromEntries(Object.entries(m).filter(([k]) => k !== "tool_calls"));
    if (kept.length) nm["tool_calls"] = kept;
    else if (isEmptyContent(nm["content"])) nm["content"] = "";
    return nm;
  });
}

const ORPHAN_ANCHOR_TEXT =
  "[SYSTEM] Mission in progress — the original request was summarized into the context above. Continue from there.";
export const LEADING_ANCHOR_TEXT =
  "[SYSTEM] Earlier turns of this conversation were summarized or trimmed to fit the context window. Continue from there.";

/** Filet : la conversation (après les `system`) s'ouvre sur un `user` ; sinon un `user` éphémère est posé. */
export function ensureUserAnchor(messages: unknown[]): unknown[] {
  let insertAt = 0;
  for (const m of messages) {
    if (roleOf(m) === "system") insertAt++;
    else break;
  }
  if (messages.some((m) => roleOf(m) === "user")) {
    const first = roleOf(insertAt < messages.length ? messages[insertAt] : null);
    if (first !== "assistant" && first !== "tool") return messages;
    log.info(
      `[sanitize] la conversation commence par un ${first} après les system — ancre user posée en ` +
        `position ${insertAt} (gabarits à alternance stricte)`,
    );
    const out = [...messages];
    out.splice(insertAt, 0, { role: "user", content: LEADING_ANCHOR_TEXT, _ephemeral: true });
    return out;
  }
  if (!messages.some((m) => roleOf(m) === "assistant" || roleOf(m) === "tool")) return messages;
  log.warn(
    `[sanitize] historique sans aucun message user (${messages.length} messages) — ancre de tâche posée en ` +
      `position ${insertAt} ; sans elle le rendu du gabarit échoue en 500.`,
  );
  const out = [...messages];
  out.splice(insertAt, 0, {
    role: "user",
    content: ORPHAN_ANCHOR_TEXT,
    _ephemeral: true,
    _task_anchor: true,
  });
  return out;
}

const ANCHOR_MAX_RATIO = 0.15;
const KEEP_RECENT_MIN = 6;

/** Queue protégée : un tiers de la conversation, entre 6 et `keepRecentMsgs`. */
export function effectiveKeepRecent(nMsgs: number): number {
  return Math.max(KEEP_RECENT_MIN, Math.min(BUDGET.keepRecentMsgs, Math.floor(nMsgs / 3)));
}

/** Dernier `user` non éphémère (ou ancre ré-épinglée `_task_anchor`) : l'énoncé de la tâche en cours. */
export function taskAnchorIndex(messages: readonly unknown[]): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (roleOf(m) !== "user") continue;
    if (hasFlag(m, "_task_anchor") || !isEphemeral(m)) return i;
  }
  return -1;
}

/** Indices never dropped: `system` messages and the task anchor (unless it weighs more than 15 % of the budget). */
export function protectedIndices(
  messages: readonly unknown[],
  perMsg: readonly number[] | null = null,
  budget: number | null = null,
): Set<number> {
  const out = new Set<number>();
  messages.forEach((m, i) => {
    if (roleOf(m) === "system") out.add(i);
  });
  const anchor = taskAnchorIndex(messages);
  if (anchor >= 0) {
    const tooHeavy =
      perMsg !== null &&
      budget !== null &&
      budget > 0 &&
      anchor < perMsg.length &&
      perMsg[anchor]! > budget * ANCHOR_MAX_RATIO;
    if (!tooHeavy) out.add(anchor);
  }
  return out;
}

/** Groupes retirés d'un bloc : un assistant à tool_calls avec ses résultats ; tout autre message seul. */
export function atomicGroups(messages: readonly unknown[]): number[][] {
  const n = messages.length;
  const owner = new Map<number, number>();
  const groups = new Map<number, number[]>();
  messages.forEach((m, i) => {
    if (owner.has(i) || !estDict(m)) return;
    const grp = [i];
    const calls = roleOf(m) === "assistant" ? toolCallsOf(m) : null;
    if (calls !== null) {
      const ids = new Set<string>();
      for (const tc of calls === "malformed" ? [] : calls) {
        const id = callId(tc);
        if (id !== null) ids.add(id);
      }
      let contiguous = true;
      const found = new Set<string>();
      for (let j = i + 1; j < n; j++) {
        if (!contiguous && [...ids].every((x) => found.has(x))) break;
        const mj = messages[j];
        if (roleOf(mj) !== "tool") {
          contiguous = false;
          continue;
        }
        if (owner.has(j)) continue;
        const tcid = resultId(mj);
        if ((tcid !== null && ids.has(tcid)) || (contiguous && tcid === null)) {
          grp.push(j);
          owner.set(j, i);
          if (tcid !== null) found.add(tcid);
        }
      }
    }
    groups.set(i, grp);
  });
  return [...groups.keys()].sort((a, b) => a - b).map((i) => groups.get(i)!);
}

const DROP_LOW_WATERMARK = 0.75;

/** What the fit of a conversation to the window reports (the fields the loop reads; the others are for the trace). */
export interface FitStats extends Dict {
  dropped?: number;
  drop_floor?: number;
  over_budget?: boolean;
  estimated?: number;
  budget?: number | null;
}

interface OptionsBudgetDur {
  modelId?: string | null;
  genCapTokens?: number | null;
  fixedOverheadTokens?: number | null;
  statsOut?: FitStats | null;
  dropFloor?: number | null;
  signal?: AbortSignal | undefined;
}

/** Dernier rempart : retire les plus anciens groupes jusqu'au filigrane bas, sans toucher `system`, ancre, queue protégée. */
export async function enforceContextBudget(
  messages: unknown[],
  ctxSize: number | null | undefined,
  options: OptionsBudgetDur = {},
): Promise<unknown[]> {
  const note = (kw: FitStats): void => {
    if (options.statsOut) Object.assign(options.statsOut, kw);
  };
  if (!ctxSize || ctxSize <= 0 || !messages.length) {
    if (messages.length) note({ ctx_unknown: true });
    return messages;
  }
  const fixed = Math.max(0, Math.trunc(options.fixedOverheadTokens || 0));
  const reserve = BUDGET.reserveTokens(ctxSize, options.genCapTokens ?? null);
  const budget = ctxSize - reserve - fixed;
  if (budget <= 0) {
    note({ over_budget: true, over_reason: "overhead", budget, ctx_size: ctxSize });
    return messages;
  }
  const perMsg = await countMessagesTokensPerMsg(messages as Dict[], options.modelId ?? null, {
    signal: options.signal,
  });
  options.signal?.throwIfAborted();
  let total = perMsg.reduce((a, b) => a + b, 0);
  if (total <= budget) {
    note({ drop_floor: 0 });
    return messages;
  }
  const n = messages.length;
  const keepTailFrom = Math.max(0, n - effectiveKeepRecent(n));
  const prot = protectedIndices(messages, perMsg, budget);
  const droppable = atomicGroups(messages).filter(
    (grp) => !grp.some((j) => j >= keepTailFrom || prot.has(j) || roleOf(messages[j]) === "system"),
  );
  const dropped = new Set<number>();
  let k = 0;
  const anchor = taskAnchorIndex(messages);
  const target = Math.trunc(budget * DROP_LOW_WATERMARK);
  const floor = droppable.slice(0, Math.max(0, Math.trunc(options.dropFloor || 0)));
  const dansCourant = (g: readonly number[]): boolean => anchor >= 0 && Math.min(...g) >= anchor;
  const retirer = (grp: readonly number[]): void => {
    for (const j of grp) dropped.add(j);
    total -= grp.reduce((a, j) => a + perMsg[j]!, 0);
    k++;
  };
  const floorCur = floor.filter(dansCourant);
  for (const grp of floor.filter((g) => !dansCourant(g))) retirer(grp);
  if (floorCur.length && total > target) for (const grp of floorCur) retirer(grp);
  if (total > budget) {
    let cutCourant = false;
    for (const grp of droppable.slice(k)) {
      if (total <= target) break;
      if (dansCourant(grp)) {
        if (total > budget) cutCourant = true;
        else if (!cutCourant) break;
      }
      retirer(grp);
    }
  }
  note({ drop_floor: k });
  if (dropped.size) {
    for (let i = 0; i < n; i++) {
      const m = messages[i];
      if (dropped.has(i) || roleOf(m) === "system") continue;
      if (roleOf(m) !== "assistant" || toolCallsOf(m) !== null || i >= keepTailFrom || prot.has(i)) break;
      dropped.add(i);
      total -= perMsg[i]!;
    }
  }
  if (!dropped.size) {
    log.warn(
      `[run_chat_multi_mcp] contexte au-dessus du budget (~${perMsg.reduce((a, b) => a + b, 0)} > ${budget}) mais ` +
        "rien de retirable (system + ancre de tâche + tour courant protégés)",
    );
    note({
      over_budget: true,
      over_reason: "nothing_droppable",
      estimated: total,
      budget,
      ctx_size: ctxSize,
    });
    return messages;
  }
  if (total > budget) {
    log.warn(
      `[run_chat_multi_mcp] contexte toujours au-dessus du budget après élagage complet (~${total} > ${budget}) — ` +
        "queue protégée trop lourde",
    );
    note({ over_budget: true, over_reason: "tail_too_heavy", estimated: total, budget, ctx_size: ctxSize });
  }
  const kept = messages.filter((_m, j) => !dropped.has(j));
  note({ dropped: dropped.size });
  log.info(
    `[run_chat_multi_mcp] fit contexte : ${dropped.size} ancien(s) message(s) retiré(s) de l'envoi pour tenir dans ` +
      `~${budget} tokens (n_ctx=${ctxSize}, réserve=${reserve}, tools=${fixed})`,
  );
  return sanitizeMessageHistory(kept);
}

const FASTPATH_MARGIN = 0.85;

interface OptionsFit {
  ctxSize: number | null | undefined;
  modelId: string | null | undefined;
  thinkingMode: boolean;
  toolsFixedTokens: number;
  visionKeep?: number;
  realCtxTokens?: number | null;
  realCtxMsgCount?: number | null;
  statsOut?: FitStats | null;
  pruneKeys?: Iterable<string> | null;
  dropFloor?: number;
  signal?: AbortSignal | undefined;
}

/** Pipeline par itération : marques d'élagage → vision → budget dur (sauté si la projection mesurée tient largement). */
export async function fitContext(workingMessages: unknown[], options: OptionsFit): Promise<unknown[]> {
  const { ctxSize, statsOut } = options;
  let out = applyPruneMarks(workingMessages, options.pruneKeys);
  out = pruneOldVisionFrames(out, options.visionKeep ?? VISION_KEEP, options.visionKeep ?? visionLimit());
  if (statsOut) {
    statsOut["fastpath"] = false;
    statsOut["dropped"] = 0;
  }
  const genCap = BUDGET.generationCap(options.thinkingMode, ctxSize);
  const reel = options.realCtxTokens;
  const compte = options.realCtxMsgCount;
  if (
    reel &&
    reel > 0 &&
    compte !== null &&
    compte !== undefined &&
    compte >= 0 &&
    compte <= out.length &&
    ctxSize &&
    ctxSize > 0
  ) {
    const budget = BUDGET.promptBudget(ctxSize, genCap, options.toolsFixedTokens);
    if (budget > 0) {
      const projected =
        Math.trunc(reel) + measuredPromptTokens(out.slice(compte), { modelId: options.modelId ?? null });
      if (projected <= budget * FASTPATH_MARGIN) {
        if (statsOut) {
          statsOut["fastpath"] = true;
          statsOut["drop_floor"] = 0;
        }
        return out;
      }
    }
  }
  const fitted = await enforceContextBudget(out, ctxSize, {
    modelId: options.modelId ?? null,
    genCapTokens: genCap,
    fixedOverheadTokens: options.toolsFixedTokens,
    statsOut,
    dropFloor: options.dropFloor ?? 0,
    signal: options.signal,
  });
  if (statsOut) {
    const recorded = statsOut["dropped"];
    statsOut["dropped"] = Math.max(
      typeof recorded === "number" ? recorded : 0,
      out.length - fitted.length,
      0,
    );
  }
  return fitted;
}
