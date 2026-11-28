// SPDX-License-Identifier: MIT
/** apps/core/src/loop/run.ts — état d'un run de la boucle : dépendances injectées, constantes du run, trace (historique d'outils borné, lot en cours, usage). */
import { config, envInt } from "@elpis/config";
import { bestEffort, estDict, estErreurAnnulation, pyJsonDumps } from "@elpis/common";

import { callFunction, partText, resultId, roleOf, toolCallsOf } from "../context/history-message";
import { estTokensText, toolPromptTokens } from "../context/tokens";
import { cacheReported, readReportedTimings, readReportedUsage } from "../llm/usage";
import type { ReportedTimings, ReportedUsage } from "../llm/usage";
import type { Slot } from "../llm/scheduler";
import { avecPartDuCompte } from "../llm/part-compte";
import { journal } from "../journal";
import { resultIsToolFailure } from "./contrat-resultat";
import type { SurEvenement } from "./evenements";
import type { ConfigMcp } from "@elpis/mcp";
import { neutraliserMarqueursTour } from "@elpis/security";
import type { SousAgent } from "@elpis/security";
import type { Dict } from "@elpis/common";
import type { OutilIntegre } from "../tools/catalogue";

import type { LlamaChatFn } from "../context/compresseur";
import type { CompactionThreshold } from "../context/porte-compaction";
import type { OptionsFlux } from "./flux-llm";
import type { PreparedCall } from "./prepared-call";
import type { UsageRequete, UsageRun } from "./usage-requete";

const log = journal("boucle.run");

export const THINKING_HISTORY_TRUNC_MARKER = "[…reasoning from earlier iterations omitted (too large)…]";

/** Borne EN PLACE le raisonnement cumulé (suffixe gardé, dernier bloc toujours entier). */
export function clipThinkingHistory(parts: string[]): void {
  const max = Math.max(0, config.THINKING_HISTORY_MAX_CHARS);
  if (max <= 0 || parts.length <= 1) return;
  const total = parts.reduce((n, p) => n + p.length, 0);
  if (total <= max) return;
  const gardes: string[] = [];
  let acc = 0;
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i]!;
    if (gardes.length && acc + p.length > max) break;
    gardes.push(p);
    acc += p.length;
  }
  gardes.reverse();
  if (gardes.length < parts.length) gardes.unshift(THINKING_HISTORY_TRUNC_MARKER);
  parts.splice(0, parts.length, ...gardes);
}

export const RUN_TOOL_HISTORY_MAX_BYTES = Math.max(
  262_144,
  envInt(process.env, "RUN_TOOL_HISTORY_MAX_BYTES") ?? 8 * 1024 * 1024,
);

function poidsJson(v: unknown): number {
  return bestEffort("[loop] json weight", () => pyJsonDumps(v, { ensureAscii: false }).length) ?? 0;
}

/** Poids des `tool_calls` d'un message (noms + arguments). */
export function toolCallArgsWeight(msg: Dict): number {
  let total = 0;
  const appels = toolCallsOf(msg);
  for (const tc of Array.isArray(appels) ? appels : []) {
    const fn = callFunction(tc);
    if (fn === null) continue;
    if (typeof fn["name"] === "string") total += fn["name"].length;
    const args = fn["arguments"];
    if (typeof args === "string") total += args.length;
    else if (args !== null && args !== undefined) total += poidsJson(args);
  }
  return total;
}

/** Poids d'un message de la `tool_history`, arguments compris. */
export function toolMsgWeight(msg: Dict): number {
  const c = msg["content"];
  let total = 0;
  if (typeof c === "string") total += c.length;
  else if (c !== null && c !== undefined) total += poidsJson(c);
  return total + toolCallArgsWeight(msg);
}

/** Borne la `tool_history` d'un run : vieux résultats puis vieux arguments élagués, structure intacte. */
export function capRunToolHistory(hist: Dict[], maxBytes = RUN_TOOL_HISTORY_MAX_BYTES): Dict[] {
  let total = hist.reduce((n, m) => n + toolMsgWeight(m), 0);
  if (total <= maxBytes) return hist;
  const out: Dict[] = hist.map((m) => ({ ...m }));
  let budgetQueue = Math.floor(maxBytes / 2);
  const proteges = new Set<number>();
  for (let i = out.length - 1; i >= 0; i--) {
    if (out[i]!["role"] !== "tool") continue;
    const w = toolMsgWeight(out[i]!);
    if (w > budgetQueue) break;
    budgetQueue -= w;
    proteges.add(i);
  }
  for (let i = 0; i < out.length; i++) {
    if (total <= maxBytes) break;
    const m = out[i]!;
    if (proteges.has(i) || m["role"] !== "tool") continue;
    const w = toolMsgWeight(m);
    if (w < 2048) continue;
    m["content"] =
      `[result pruned — ${w} characters; this run's tool history exceeded its budget of ${Math.floor(maxBytes / (1024 * 1024))} MB]`;
    m["content_elided"] = true;
    total -= w - toolMsgWeight(m);
  }
  if (total > maxBytes) {
    const garde = Math.max(0, out.length - 8);
    for (let i = 0; i < garde; i++) {
      if (total <= maxBytes) break;
      const m = out[i]!;
      const calls = toolCallsOf(m);
      if (roleOf(m) !== "assistant" || !Array.isArray(calls)) continue;
      const w = toolCallArgsWeight(m);
      if (w < 2048) continue;
      const appels = calls.map((tc: unknown) => {
        if (!estDict(tc)) return tc;
        const fn: Dict = { ...callFunction(tc) };
        const args = fn["arguments"];
        const n = typeof args === "string" ? args.length : 0;
        if (n >= 512)
          fn["arguments"] = pyJsonDumps(
            { _elided: `arguments pruned — ${n} characters (tool_history budget reached)` },
            { ensureAscii: false },
          );
        return { ...tc, function: fn };
      });
      out[i] = { ...m, tool_calls: appels, args_elided: true };
      total -= w - toolCallArgsWeight(out[i]!);
    }
  }
  if (total > maxBytes)
    log.warn(`[run_chat_multi_mcp] tool_history encore à ${total} o après élagage (budget ${maxBytes} o)`);
  return out;
}

/** `content` as text: the text itself, or the text of each part of a multimodal list (a bare string is a part); anything else is no text. */
export function contentText(content: unknown): string {
  if (Array.isArray(content))
    return content
      .map((part: unknown) => (typeof part === "string" ? part : (partText(part) ?? "")))
      .join("");
  return typeof content === "string" ? content : "";
}

export type FluxFn = (
  messages: readonly unknown[],
  tools: readonly unknown[] | null,
  o: OptionsFlux,
) => Promise<Dict>;

/** Dépendances injectées dans les sous-routines (points de substitution des tests). */
export interface LoopDeps {
  stream: FluxFn;
  recordMetric: (...args: unknown[]) => unknown;
  /** Résumé de la compaction dans le tour (appel unique sans outils, dans le slot du tour). */
  llamaChat: LlamaChatFn;
}

export interface ChampsRun {
  onEvent: SurEvenement;
  username: string;
  model: string | null;
  chatId: string | null;
  userId: number | null;
  samplingOverride: Dict | null;
  thinkingMode: boolean;
  isCancelled: (() => boolean) | null;
  signal: AbortSignal | undefined;
  slot: Slot | null;
  compressionEnabled: boolean | null;
  /** Tour éphémère : aucune indexation pour session_search. */
  ephemeral?: boolean;
  compactionMaxRounds: number | null;
  priority: string;
  liveShell: boolean;
  /** Captures d'étape du navigateur demandées à l'hôte d'outils (`_meta.web_captures`) ; absent : aucune. */
  webCaptures?: boolean;
  /** Périmètre du sous-agent qui fait ce run, `null` pour un tour de premier niveau. */
  subagent?: SousAgent | null;
  /** Conclusion demandée par le parent (`task_send` wrap_up) : coupe aussi l'appel d'outil en cours de l'enfant. */
  conclure?: AbortSignal | null;
  wrapupSuffix?: string | null;
  surTexteSynthese?: ((delta: string) => void) | null;
  /** La réflexion des tours d'outils repart au moteur (`reasoning_content`), décidé une fois par run ; absent, relu du profil du moteur. */
  reflexionRendue?: boolean;
  /** Affinité de slot llama.cpp du run (cf. `OptionsRun`). */
  slotKey?: string | null;
  slotAvoid?: (() => Iterable<number>) | null;
  slotPrefere?: (() => number | null) | null;
  surSlot?: ((slot: number) => void) | null;
  /** Seuil de compaction du run, tel que reçu ; `null` : celui de l'instance. */
  compactionThreshold?: CompactionThreshold | null;
  startTime: number;
  modelHasVision: boolean;
  chatKeySuffix: string;
  runLogTok: string;
  toolsPayload: Dict[];
  toolCfgMap: ReadonlyMap<string, ConfigMcp>;
  builtinHandlers: ReadonlyMap<string, OutilIntegre["handler"]>;
  toolsPayloadChars: number;
  maxIter: number;
  effectiveIterBudget: number;
  hardIterCap: number;
}

/** Constantes d'un run, résolues par le prélude ; le slot du tour porte chaque appel au moteur. */
export class RunContext {
  readonly c: Readonly<ChampsRun>;

  constructor(c: ChampsRun) {
    this.c = Object.freeze({ ...c });
  }

  /** Annulation demandée par l'appelant (Stop, client parti). */
  cancelled(): boolean {
    return Boolean((this.c.isCancelled && this.c.isCancelled()) || this.c.signal?.aborted);
  }

  /** Affinité de slot à joindre aux options de chaque appel au moteur du run. */
  optionsSlot(): Pick<OptionsFlux, "slotKey" | "slotAvoid" | "slotPrefere" | "surSlot"> {
    const { slotKey, slotAvoid, slotPrefere, surSlot } = this.c;
    return {
      ...(slotKey ? { slotKey } : {}),
      ...(slotAvoid ? { slotAvoid } : {}),
      ...(slotPrefere ? { slotPrefere } : {}),
      ...(surSlot ? { surSlot } : {}),
    };
  }

  /** Un appel au moteur dans la part du compte, puis dans le slot du tour (créneau repris puis rendu en optimized) ; `signal` interrompt aussi l'attente de la part. */
  appelLLM<T>(fn: () => Promise<T>, signal: AbortSignal | undefined = this.c.signal): Promise<T> {
    const slot = this.c.slot;
    return avecPartDuCompte(this.c.username, signal, () => (slot ? slot.appelLLM(fn) : fn()), {
      basse: slot?.priority === "low",
      sansAttente: slot?.creneauTenu === true,
    });
  }
}

/** Résultat d'un appel dont l'exécution a été interrompue sans confirmation (matérialisation du lot, reprise d'un sous-agent). */
export const SENTINELLE = pyJsonDumps(
  {
    error:
      "interrupted before completion: execution NOT confirmed (the tool may have partly acted); check the state before running it again",
  },
  { ensureAscii: false },
);

/** Usage of a run as it builds up, read when the run dies before it could be recorded. */
export interface RunUsageAcc {
  in?: number;
  out?: number;
  cache_read?: number;
  cache_creation?: number;
  tool_in?: number;
  cache_reported?: number;
  cache_hits?: number;
  iterations?: number;
  model?: string | null;
  inflight_in?: number;
  recorded?: boolean;
}

/** Trace d'un run, complétée par chaque phase de la boucle. */
export class RunRecord {
  usageAcc: RunUsageAcc | null = null;
  events: Dict[] = [];
  runToolHistory: Dict[] = [];
  /** Liste de travail courante de la boucle (tête assemblée comprise), posée à chaque remplacement : compaction, aplatissement. */
  travail: Dict[] = [];
  /** Messages envoyés au dernier appel du moteur (forme d'entrée du flux, après élagage et ajustement au contexte), copie de la liste. */
  envoye: Dict[] = [];
  /** Dernière demande de l'utilisateur, avant les blocs que le harnais lui ajoute (héritée par un sous-agent `inherit`). */
  demande = "";
  allThinking: string[] = [];
  /** Usage report and timings of the last reply the engine gave. */
  lastUsage = readReportedUsage(undefined);
  lastTimings = readReportedTimings(undefined);
  cumulIn = 0;
  cumulOut = 0;
  cumulCacheRead = 0;
  cumulCacheCreation = 0;
  cumulToolIn = 0;
  /** Requêtes abouties dont le moteur a rapporté le cache, et celles dont une part de l'entrée en venait. */
  cumulCacheReported = 0;
  cumulCacheHits = 0;
  toolDefsTokens: number | null = null;
  cumulReasoning: number | null = null;
  /** Requêtes coupées (échéance, délai, annulation) : usage rapporté par le moteur, hors des cumuls des requêtes abouties. */
  coupees: UsageRequete = { entree: 0, sortie: 0, cache: 0 };
  /** Reçoit l'usage cumulé après chaque requête (`OptionsRun.surUsage`). */
  surUsage: ((u: UsageRun) => void) | null = null;
  batchPartial = new Map<number, string>();
  batchPrepared: PreparedCall[] = [];
  deltaPendingIter: number | null = null;
  ctxSize = 0;
  gaugeCtxTotal = 0;
  toolsTokCounted: [number, boolean] | null = null;
  budgetDropFloor = 0;
  runPruneKeys = new Set<string>();
  pruneKeysNew: string[] = [];

  recordFileMutation(evt: Dict, resultStr: unknown): void {
    const path = evt["path"];
    if (!path) return;
    this.events.push({ type: "tool_result", name: evt["name"], path, ok: !resultIsToolFailure(resultStr) });
  }

  /** Part OUTILS de l'entrée d'un appel abouti, bornée par son entrée réelle ; best-effort. */
  noteToolInput(
    msgs: readonly unknown[],
    toolsPayload: readonly unknown[] | null,
    model: string | null | undefined,
    promptTokens: number,
  ): void {
    try {
      if (this.toolDefsTokens === null) {
        if (this.toolsTokCounted) this.toolDefsTokens = Math.trunc(this.toolsTokCounted[0]);
        else if (toolsPayload && toolsPayload.length)
          this.toolDefsTokens = estTokensText(pyJsonDumps(toolsPayload, { ensureAscii: false }));
        else this.toolDefsTokens = 0;
      }
      const p = Math.max(0, promptTokens);
      const n = toolPromptTokens(msgs, model || null, { defsTokens: this.toolDefsTokens });
      this.cumulToolIn += Math.min(n, p);
    } catch (e) {
      log.debug(`tool_input_tokens : ${String(e)}`);
    }
  }

  /** Une requête aboutie : comptée si le moteur a rendu son entrée et rapporté le cache, servie par le cache si une part en vient. */
  compterRequete(usage: ReportedUsage, timings: ReportedTimings): void {
    if (usage.prompt <= 0 || !cacheReported(usage, timings)) return;
    this.cumulCacheReported += 1;
    if (usage.cacheRead > 0) this.cumulCacheHits += 1;
  }

  usageNote(o: { effectiveIter: number; model: string | null | undefined; recorded?: boolean }): void {
    if (this.usageAcc === null) return;
    Object.assign(this.usageAcc, {
      in: this.cumulIn,
      out: this.cumulOut,
      cache_read: this.cumulCacheRead,
      cache_creation: this.cumulCacheCreation,
      tool_in: this.cumulToolIn,
      cache_reported: this.cumulCacheReported,
      cache_hits: this.cumulCacheHits,
      iterations: o.effectiveIter,
      model: o.model,
      inflight_in: 0,
    });
    if (o.recorded) this.usageAcc.recorded = true;
    this.publierUsage();
  }

  /** Usage rapporté d'une requête coupée ajouté à part (les métriques du run restent celles des requêtes abouties), puis publié. */
  noterCoupee(u: UsageRequete): void {
    if (u.entree <= 0 && u.sortie <= 0) return;
    const c = this.coupees;
    this.coupees = { entree: c.entree + u.entree, sortie: c.sortie + u.sortie, cache: c.cache + u.cache };
    this.publierUsage();
  }

  /** Usage cumulé (requêtes abouties et coupées, rapporté par le moteur) remis à `surUsage` ; réflexion seulement si le moteur la rapporte, jamais estimée ; jamais d'échec. */
  publierUsage(): void {
    if (this.surUsage === null) return;
    const c = this.coupees;
    try {
      this.surUsage({
        entree: this.cumulIn + c.entree,
        sortie: this.cumulOut + c.sortie,
        cache: this.cumulCacheRead + c.cache,
        reflexion: this.cumulReasoning ?? 0,
      });
    } catch (e) {
      log.debug(`usage du run non publié : ${String(e)}`);
    }
  }

  /** Delta du run sans `assistant.tool_calls` terminal orphelin, borné. */
  deltaSnapshot(): Dict[] {
    const hist = [...this.runToolHistory];
    while (hist.length) {
      const d = hist[hist.length - 1]!;
      if (d["role"] !== "assistant" || !Array.isArray(d["tool_calls"]) || !d["tool_calls"].length) break;
      hist.pop();
    }
    return capRunToolHistory(hist);
  }

  /** Pose le lot EN COURS avant son exécution ; rend la table des résultats à remplir. */
  ouvrirLot(prepared: PreparedCall[]): Map<number, string> {
    this.batchPartial = new Map();
    this.batchPrepared = prepared;
    return this.batchPartial;
  }

  /** Matérialise le round interrompu : vrai résultat ou sentinelle pour chaque appel (idempotente). */
  materializeInterruptedBatch(): void {
    if (!this.batchPrepared.length) return;
    const deja = new Map<string, Dict>();
    for (const m of this.runToolHistory) {
      const id = resultId(m);
      if (roleOf(m) === "tool" && id !== null) deja.set(id, m);
    }
    let reels = 0;
    this.batchPrepared.forEach((p, i) => {
      const cid = p.call_id;
      let res = this.batchPartial.get(i);
      const prev = deja.get(cid);
      if (prev !== undefined) {
        if (res !== undefined && prev["content"] === SENTINELLE) {
          prev["content"] = neutraliserMarqueursTour(res);
          reels++;
        }
        return;
      }
      if (res === undefined) res = SENTINELLE;
      else {
        res = neutraliserMarqueursTour(res);
        reels++;
      }
      this.runToolHistory.push({ role: "tool", tool_call_id: cid, content: res });
    });
    if (reels)
      log.warn(
        `[run_chat_multi_mcp] annulation en plein lot : ${reels} outil(s) déjà exécuté(s) matérialisé(s) dans la tool_history du partiel (sinon « Continuer » les rejouait).`,
      );
  }

  /** Instantané de la `tool_history` émis sur annulation en pleine boucle d'outils ; tout échec est tu. */
  async emitPartialSnapshot(onEvent: SurEvenement): Promise<void> {
    try {
      this.materializeInterruptedBatch();
      const ph = this.deltaSnapshot();
      if (ph.length && onEvent) await onEvent({ type: "tool_history_partial", tool_history: ph });
      if (this.pruneKeysNew.length && onEvent)
        await onEvent({ type: "prune_state", keys: [...this.pruneKeysNew] });
    } catch (e) {
      log.debug(`emit_partial_tool_history_snapshot : ${String(e)}`);
    }
  }

  /** Attente hors des blocs d'annulation : une annulation ici émet l'instantané avant de remonter. */
  async guardCancel<T>(onEvent: SurEvenement, p: Promise<T>, signal?: AbortSignal): Promise<T> {
    try {
      return await p;
    } catch (e) {
      if (estErreurAnnulation(e) || signal?.aborted) await this.emitPartialSnapshot(onEvent);
      throw e;
    }
  }

  /** Dernier texte assistant de CE run (jamais celui du tour précédent). */
  lastAssistantText(): string {
    for (let i = this.runToolHistory.length - 1; i >= 0; i--) {
      const m = this.runToolHistory[i];
      if (roleOf(m) === "assistant") {
        const t = contentText(m?.["content"]);
        if (t.trim()) return t;
      }
    }
    return "";
  }
}
