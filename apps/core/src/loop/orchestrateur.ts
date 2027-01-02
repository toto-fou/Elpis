// SPDX-License-Identifier: MIT
/** apps/core/src/loop/orchestrateur.ts — the agent loop (the only chat function): prelude, LLM ↔ tool iterations, budgets, exits. */
import type { McpConfig } from "@elpis/mcp";
import { config } from "@elpis/config";
import { bestEffort, CancelledError, estDict, estErreurAnnulation, safeSlice } from "@elpis/common";

import { ephemeral, mergeUserSuffix } from "../context/elagage";
import { assembleOperationalContext } from "../context/assemblage";
import { contentText, roleOf } from "../llm/history-message";
import type { CompactionThreshold } from "../context/porte-compaction";
import { LLAMA_MAX_TOOL_ITERATIONS } from "../llm/constantes";
import type { SlotAffinity } from "../llm/constantes";
import { resolveContextWindow } from "../llm/fenetre-contexte";
import { verifyLlmAvailability } from "../llm/sante";
import { journal } from "../journal";
import { t } from "../language";
import { neutraliserMarqueursTour } from "@elpis/security";
import type { SousAgent } from "@elpis/security";
import type { Dict } from "@elpis/common";

import { collectMcpTools, toolServer } from "../tools/catalogue";
import type { OutilIntegre } from "../tools/catalogue";
import { debutBoucle } from "../tools/builtin/task/concurrence";
import { renderChecklist } from "../tools/builtin/format-todo";
import { compactionAvecSlot, llamaChatCompaction } from "./appels-uniques";
import {
  classifyTextReply,
  CycleGuard,
  jalonDansDernierResultat,
  NATIF,
  openNativeRound,
  openTextRound,
  recordToolCallMetricSafe,
  relaunchUnparsedCall,
  runToolBatch,
  TEXTE,
  TruncationGuard,
} from "./dispatch-outils";
import type { ChannelSpec } from "./dispatch-outils";
import { emit } from "./evenements";
import type { SurEvenement } from "./evenements";
import { llamaChatWithToolsStream } from "./flux-llm";
import {
  compteSuspenduLu,
  imageViewer,
  portTodos,
  portVisionBureau,
  recordTurnUsage,
  tokenHex,
} from "./ports";
import { ResumeState } from "./reprise";
import { RunContext, RunRecord } from "./run";
import type { PreparedCall } from "./prepared-call";
import type { LoopDeps } from "./run";
import { finishOk, finishOnError, finishOnLimit, usageCumule } from "./sortie";
import type { SortieRun, StopCause } from "./sortie";
import { callLlm, garderGenerationCoupee, LLMTurnState } from "./tour-llm";
import { travailCanonique } from "./travail";
import type { UsageRun } from "./usage-requete";

const log = journal("boucle.orchestrateur");

/** Final iterations that receive "Wrap up" then "LAST": 5, reduced to a quarter of a budget under 20. */
export function fenetreFinBudget(n: number): number {
  return Math.max(1, Math.min(5, Math.floor(n / 4)));
}

/** True if the line for `k`/`n` says "Wrap up" or "LAST" (and not the failure cap, which takes priority). */
export function estFinDeBudget(k: number, n: number, hardLeft: number | null = null): boolean {
  if (hardLeft !== null && hardLeft > 0 && hardLeft <= 5) return false;
  return n > 0 && k > 0 && k < n && n - k <= fenetreFinBudget(n);
}

/** `<harness_status>` line at the milestones of the budget (50 %, 75 %, final window) or of the failure cap; `null` otherwise. */
export function harnessStatusLine(
  k: number,
  n: number,
  o: {
    wallLeftS?: number | null;
    hardLeft?: number | null;
    ctxLeft?: number | null;
    ctxSize?: number | null;
  } = {},
): string | null {
  const hardLeft = o.hardLeft ?? null;
  if (hardLeft !== null && hardLeft > 0 && hardLeft <= 5 && (n <= 0 || k < n))
    return (
      `<harness_status>Failed-call ceiling: only ${hardLeft} attempt(s) left before this turn is stopped for repeated ` +
      "tool failures (this is NOT the step budget). Your recent tool calls are failing: change approach — re-read the " +
      "actual error, verify arguments and paths, or report the blocker instead of retrying.</harness_status>"
    );
  if (n <= 0 || k <= 0 || k >= n) return null;
  const left = n - k;
  const moitie = k === Math.floor((n + 1) / 2);
  const troisQuarts = k === Math.floor((3 * n + 3) / 4);
  const fin = fenetreFinBudget(n);
  if (!(moitie || troisQuarts || left <= fin)) return null;
  let corps: string;
  if (left === 1)
    corps = `Tool-iteration budget: ${k}/${n} used — LAST iteration available. Deliver your final answer now; call one more tool only if answering is impossible without it.`;
  else if (left <= fin)
    corps = `Tool-iteration budget: ${k}/${n} used — only ${left} left. Wrap up: finish the essential steps, then deliver the final answer. Do not start anything new.`;
  else
    corps = `Tool-iteration budget: ${k}/${n} used, ${left} left. Plan the remaining work to fit. If the goal is already reached, stop calling tools and answer now; otherwise keep going — do not stop early while budget remains.`;
  if (o.wallLeftS !== null && o.wallLeftS !== undefined)
    corps += ` Wall-clock remaining: ~${Math.max(0, Math.floor(Math.floor(o.wallLeftS / 60)))} min.`;
  if (o.ctxSize && o.ctxSize > 0 && o.ctxLeft !== null && o.ctxLeft !== undefined)
    corps += ` Context window: ~${Math.floor(Math.max(0, Math.trunc(o.ctxLeft)) / 1000)}k of ${Math.floor(Math.trunc(o.ctxSize) / 1000)}k tokens left.`;
  return `<harness_status>${corps}</harness_status>`;
}

/** `<todo_status>` block of a turn's start (turn markers of the contents made inert) when the chat's persisted list keeps open tasks; `null` otherwise. */
export async function todoStatusReminder(username: string, chatId: string | null): Promise<string | null> {
  if (!chatId || chatId === "default") return null;
  const port = portTodos();
  if (port === null) return null;
  const todos = (await bestEffort("[loop] todo reminder", () => port.todosDuChat(username, chatId))) ?? null;
  const ouvertes = (todos ?? []).filter(
    (t) => estDict(t) && (t["status"] === "pending" || t["status"] === "in_progress"),
  ).length;
  if (!ouvertes) return null;
  return (
    `<todo_status>Your session todo list from previous turns still has ${ouvertes} open task(s):\n` +
    neutraliserMarqueursTour(renderChecklist(todos)) +
    "\nUnless the user's latest message changes the plan, resume this work: set the task you start to in_progress, " +
    "mark each task completed as soon as it is done (or cancelled if obsolete) — always via todowrite with the FULL " +
    "updated list, every item with its content (copied verbatim) and its status.</todo_status>"
  );
}

/** The parent's channel to a background child (`task_send`): messages ready to add before the next request, wrap-up asked. */
interface CanalParent {
  recevoir(): string[];
  readonly conclure: AbortSignal;
}

export interface OptionsRun extends SlotAffinity {
  messages: readonly unknown[];
  mcpConfigs?: readonly McpConfig[] | null;
  onEvent?: SurEvenement;
  username?: string;
  model?: string | null;
  builtinTools?: Readonly<Record<string, OutilIntegre>> | null;
  isCancelled?: (() => boolean) | null;
  signal?: AbortSignal | undefined;
  chatId?: string | null;
  samplingOverride?: Dict | null;
  thinkingMode?: boolean;
  allowedToolNames?: ReadonlySet<string> | null;
  memoryEnabled?: boolean;
  priority?: string;
  compressionPrevState?: Dict | null;
  denyToolNames?: Iterable<string> | null;
  liveShell?: boolean;
  /** Browser step captures asked of the tool host (account setting). */
  webCaptures?: boolean;
  compressionEnabled?: boolean | null;
  compactionThreshold?: CompactionThreshold | null;
  compactionMaxRounds?: number | null;
  pruneKeys?: readonly unknown[] | null;
  /** The user can answer approvals during this run (turn of a chat); absent: "ask" refuses (routine, subagent, wake). */
  askApprovals?: boolean;
  readOnly?: boolean;
  userId?: number | null;
  /** Scope of a sub-agent (`task`): filtered manifest, carried in the `_meta` of local calls, no disk warning. */
  subagent?: SousAgent | null;
  /** Absolute soft deadline in the process's monotonic time (`performance.now()`, ms) set by the caller, prelude and slot wait included (a sub-agent: start of `task`): milestones, the cut of the current generation and the clean stop with a synthesis are measured against it; absent, only `LLAMA_TOOL_LOOP_MAX_S` applies. */
  echeanceMs?: number | null;
  /** Added to the synthesis instruction when a budget runs out (report of a sub-agent). */
  wrapupSuffix?: string | null;
  /** Receives the text of the final synthesis as it is generated: a hard timeout that interrupts it keeps what was produced. */
  surTexteSynthese?: ((delta: string) => void) | null;
  /** Receives the run's cumulative usage after each request to the engine, cut requests included (what the engine reported, else zero): live consumption of a sub-agent. */
  surUsage?: ((u: UsageRun) => void) | null;
  /** Room (characters) of the question's suffix in the stored one, for a byte-exact replay; absent = no bound. */
  userSuffixRoom?: number | null;
  /** Each `<harness_status>` sent to the model; `finDeBudget`: a "Wrap up" or "LAST" line (summary of a sub-agent). */
  surPointEtape?: ((p: { texte: string; finDeBudget: boolean }) => void) | null;
  /** The parent's channel (background child): its messages are added as `user` before each request; its wrap-up counts as the soft deadline (generation cut, synthesis). */
  canal?: CanalParent | null;
  /** Receives, once the context is assembled, the reader of the current working messages in canonical form (raw head, what the engine saw, complete call/result pairs): resuming a sub-agent. */
  exposerTravail?: ((lire: () => Dict[]) => void) | null;
  /** Substitution points for tests (stream function, tool metric, compaction summary). */
  deps?: Partial<LoopDeps>;
}

/** Last request of the user (what a child gets with `inherit`): never the message of a wake-up by a job (`<job_event>`), which the user did not write. */
export function derniereDemandeUtilisateur(messages: readonly unknown[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (!estDict(m) || m["role"] !== "user") continue;
    const texte = contentText(m["content"]);
    if (m["origin"] !== "job_wake" && !/^\s*(?:\[Automatic wake-up|<job_event\b)/u.test(texte)) return texte;
  }
  return "";
}

/** Usage of a run that died, cancelled or on an exception, if it consumed something and is not recorded yet. */
function usageRunInterrompu(rec: RunRecord, t0: number, status: string, errorKind = ""): void {
  const input = rec.cumulIn + rec.inflightIn;
  if (rec.usageRecorded || (input <= 0 && rec.cumulOut <= 0)) return;
  recordTurnUsage({
    model: rec.lastModel || config.LLAMA_MODEL,
    path: "tools",
    inputTokens: input,
    outputTokens: rec.cumulOut,
    submittedTokens: input,
    thinkingTokens: 0,
    usage: usageCumule(rec),
    cacheReportedCalls: rec.cumulCacheReported,
    cacheHitCalls: rec.cumulCacheHits,
    durationMs: Math.trunc((Date.now() / 1000 - t0) * 1000),
    iterations: rec.lastIter,
    status,
    errorKind,
  });
}

/** The agent loop: `[final text, file mutations, metrics]`; tracked among the account's runs (attribution of sub-agents' files), usage of an interrupted run recorded, capture released. */
export async function runChatMultiMcp(o: OptionsRun): Promise<SortieRun> {
  const rec = new RunRecord();
  const t0 = Date.now() / 1000;
  const finBoucle = o.subagent ? null : debutBoucle(o.username ?? "guest", o.chatId ?? null, !o.readOnly);
  try {
    return await runImpl(o, rec);
  } catch (e) {
    if (estErreurAnnulation(e) || o.signal?.aborted) usageRunInterrompu(rec, t0, "cancelled");
    else usageRunInterrompu(rec, t0, "error", e instanceof Error ? e.name : typeof e);
    throw e;
  } finally {
    finBoucle?.();
    bestEffort("[loop] screenshot release", () =>
      portVisionBureau()?.clearLastScreenshotFor(`${o.username ?? "guest"}:${o.chatId || "default"}`),
    );
  }
}

async function runImpl(o: OptionsRun, rec: RunRecord): Promise<SortieRun> {
  const onEvent = o.onEvent ?? null;
  const username = o.username ?? "guest";
  const model = o.model ?? null;
  const chatId = o.chatId ?? null;
  const signal = o.signal;
  await verifyLlmAvailability();
  const startTime = Date.now() / 1000;
  const modelHasVision =
    (await bestEffort(
      "[loop] model vision support",
      async () => (await portVisionBureau()?.modelSupportsVision(model || config.LLAMA_MODEL || "")) ?? false,
    )) ?? false;
  const chatKeySuffix = chatId || "default";
  const view = o.userId ? imageViewer()?.({ userId: o.userId, chatId, messages: o.messages as Dict[] }) : {};
  const catalogue = await collectMcpTools(o.mcpConfigs ?? [], { ...o.builtinTools, ...view }, onEvent, {
    ...o,
    sousAgent: o.subagent,
  });
  const { toolCfgMap, toolsPayload, builtinHandlers } = catalogue;
  const allowed = [...new Set([...toolCfgMap.keys(), ...builtinHandlers.keys()])].sort();
  if (onEvent && catalogue.connectedServerNames.length)
    await emit(onEvent, {
      type: "mode",
      phase: "tools",
    });
  const [assemble, ax] = await assembleOperationalContext(o.messages, {
    allowedToolNames: allowed,
    username,
  });
  let workingMessages = assemble as Dict[];
  const demande = derniereDemandeUtilisateur(workingMessages);
  const rappel = allowed.includes("todowrite") ? await todoStatusReminder(username, chatId) : null;
  const brut = [rappel, ax].filter(Boolean).join("\n\n");
  const room = o.userSuffixRoom;
  const suffixe = room === null || room === undefined ? brut : safeSlice(brut, 0, Math.max(0, room));
  if (suffixe) {
    const queue = workingMessages[workingMessages.length - 1];
    if (queue !== undefined && roleOf(queue) === "user") {
      workingMessages[workingMessages.length - 1] = {
        ...queue,
        content: mergeUserSuffix(queue["content"], suffixe),
      };
      await emit(onEvent, { type: "llm_user_suffix", text: suffixe });
    } else if (roleOf(queue) !== "assistant") workingMessages.push(ephemeral("user", suffixe));
  }
  rec.demande = demande;
  rec.surUsage = o.surUsage ?? null;
  rec.travail = workingMessages;

  let maxIter = LLAMA_MAX_TOOL_ITERATIONS;
  const plafondUi = Math.max(500, LLAMA_MAX_TOOL_ITERATIONS * 4);
  const override = o.samplingOverride?.["max_tool_iterations"];
  if (typeof override === "number" || typeof override === "boolean") {
    const v = Math.trunc(Number(override));
    if (v >= 1 && v <= plafondUi) maxIter = v;
  }
  if (maxIter !== LLAMA_MAX_TOOL_ITERATIONS)
    log.info(
      `[run_chat_multi_mcp] max_tool_iterations override: ${maxIter} (default ${LLAMA_MAX_TOOL_ITERATIONS})`,
    );
  const toolsPayloadChars = toolsPayload.length
    ? (bestEffort("[loop] tools payload size", () => JSON.stringify(toolsPayload).length) ?? 0)
    : 0;
  try {
    rec.ctxSize = await resolveContextWindow(model || config.LLAMA_MODEL || "");
  } catch (e) {
    if (estErreurAnnulation(e)) throw e;
    rec.ctxSize = 0;
  }
  rec.gaugeCtxTotal = rec.ctxSize > 0 ? rec.ctxSize : 0;
  const budget = maxIter;
  const capDur = Math.max(maxIter * 2, maxIter + 10);
  let effectiveIter = 0;
  let hardIter = 0;
  const st = LLMTurnState.forRun({
    compressionPrevState: o.compressionPrevState ?? null,
    compactionThreshold: o.compactionThreshold ?? null,
    compactionMaxRounds: o.compactionMaxRounds ?? null,
    maxIter,
  });
  let stop: StopCause | null = null;
  const murS = Number(config.LLAMA_TOOL_LOOP_MAX_S || 0);
  const debutBoucle = performance.now() / 1000;
  const echeanceMs = o.echeanceMs && o.echeanceMs > 0 ? o.echeanceMs : null;
  /** Time left (s) before the loop's wall, the nearer of the absolute deadline and the relative wall; `null` without a wall. */
  const murRestantS = (): number | null => {
    const relatif = murS > 0 ? murS - (performance.now() / 1000 - debutBoucle) : null;
    const absolu = echeanceMs !== null ? (echeanceMs - performance.now()) / 1000 : null;
    return relatif === null || (absolu !== null && absolu < relatif) ? absolu : relatif;
  };
  const cycle = new CycleGuard();
  rec.runPruneKeys = new Set((o.pruneKeys ?? []).filter((k): k is string => typeof k === "string"));
  let malformedRetry = 0;
  let dernierJalon: string | null = null;
  const runLogTok = tokenHex(4);
  const trunc = new TruncationGuard();
  const resume = new ResumeState();
  const conclure = o.canal?.conclure ?? null;
  /** The parent's messages added as `user` (kept in the resume history) before the next request to the engine. */
  const poserMessagesParent = (): void => {
    for (const texte of o.canal?.recevoir() ?? []) workingMessages.push({ role: "user", content: texte });
  };

  /** Budget milestone: in the batch's last tool result with native calls (a `user` message mid-turn would make the chat template drop the turn's reasoning), else an ephemeral message. */
  const injecterPointEtape = (natif: boolean): void => {
    const hardLeft = Math.max(0, capDur - hardIter);
    const occ = rec.lastUsage.prompt + rec.lastUsage.completion;
    const ligne = harnessStatusLine(effectiveIter, budget, {
      wallLeftS: murRestantS(),
      hardLeft,
      ctxLeft: occ ? rec.ctxSize - occ : null,
      ctxSize: rec.ctxSize,
    });
    if (!ligne) return;
    const cle = hardLeft <= 5 ? `hard:${hardLeft}` : `steps:${effectiveIter}`;
    if (cle === dernierJalon) return;
    dernierJalon = cle;
    if (!(natif && jalonDansDernierResultat(workingMessages, ligne)))
      workingMessages.push(ephemeral("user", ligne));
    o.surPointEtape?.({
      texte: ligne,
      finDeBudget: estFinDeBudget(effectiveIter, budget, hardLeft),
    });
  };

  const ctx = new RunContext({
    ...o,
    onEvent,
    username,
    model,
    chatId,
    userId: o.userId ?? null,
    samplingOverride: o.samplingOverride ?? null,
    thinkingMode: o.thinkingMode ?? false,
    isCancelled: o.isCancelled ?? null,
    compressionEnabled: o.compressionEnabled ?? null,
    compactionMaxRounds: o.compactionMaxRounds ?? null,
    priority: o.priority ?? "high",
    liveShell: o.liveShell ?? false,
    conclure,
    startTime,
    modelHasVision,
    chatKeySuffix,
    runLogTok,
    toolsPayload,
    toolCfgMap,
    builtinHandlers,
    confirmations: catalogue.confirmations,
    readOnlyTools: catalogue.readOnlyTools,
    askApprovals: o.askApprovals ?? false,
    toolsPayloadChars,
    maxIter,
    effectiveIterBudget: budget,
    hardIterCap: capDur,
  });
  const deps: LoopDeps = {
    stream: o.deps?.stream ?? llamaChatWithToolsStream,
    recordMetric:
      o.deps?.recordMetric ??
      ((...a: unknown[]) => {
        const [who, chat, tool, status, ms, more] = a as Parameters<typeof recordToolCallMetricSafe>;
        const server = toolServer(toolCfgMap.get(tool));
        recordToolCallMetricSafe(who, chat, tool, status, ms, { ...more, server });
      }),
    llamaChat:
      o.deps?.llamaChat ?? (ctx.c.subagent ? compactionAvecSlot(ctx.optionsSlot()) : llamaChatCompaction),
  };

  o.exposerTravail?.(() => travailCanonique(ctx, rec, o.messages));

  /** Wall clock reached or wrap-up asked by the parent: no more tools nor generation, exit through the synthesis turn without tools. */
  const arretMur = async (): Promise<StopCause> => {
    const wrapUp = conclure?.aborted === true;
    await emit(onEvent, {
      type: "notice",
      level: "warn",
      message: t(wrapUp ? "server:turn.wrap_up_asked" : "server:turn.time_budget"),
    });
    log.warn(
      wrapUp
        ? "[run_chat_multi_mcp] conclusion requested by the parent → summary"
        : `[run_chat_multi_mcp] wall-clock budget reached (wall ${murS}s, deadline ${echeanceMs ?? "none"}) → summary`,
    );
    return wrapUp ? "wrap_up" : "wallclock";
  };

  /** Suspended account (state read again in the database): clean stop like a cancellation; a failed read also stops the run (fail closed), with an error, and is logged. */
  const arretSiSuspendu = async (): Promise<void> => {
    if (!(await compteSuspenduLu(o.userId, (m) => log.error(m)))) return;
    log.info(`[run_chat_multi_mcp] account suspended (user=${o.userId}) → stop`);
    await rec.emitPartialSnapshot(onEvent);
    throw new CancelledError("account suspended");
  };

  while (effectiveIter < budget && hardIter < capDur && stop === null) {
    await rec.guardCancel(onEvent, Promise.resolve(), signal);
    if (ctx.cancelled()) {
      log.info("[run_chat_multi_mcp] Cancellation requested by the user → stop");
      await rec.emitPartialSnapshot(onEvent);
      throw new CancelledError("User canceled");
    }
    await arretSiSuspendu();
    poserMessagesParent();
    if (conclure?.aborted || ((murRestantS() ?? 1) < 0 && (effectiveIter > 0 || hardIter > 0))) {
      stop = await arretMur();
      continue;
    }
    const iteration = hardIter;
    await emit(onEvent, {
      type: "iteration",
      n: effectiveIter + 1,
      max: budget,
      tokens_used: rec.cumulIn + rec.cumulOut,
      context_tokens: rec.lastUsage.prompt + rec.lastUsage.completion,
    });
    await emit(onEvent, { type: "mode", phase: "thinking" });

    const turn = await callLlm(ctx, rec, st, resume, deps, workingMessages, {
      iteration,
      effectiveIter,
      murRestantS,
    });
    workingMessages = turn.messages;
    rec.travail = workingMessages;
    if (turn.outcome === "echeance") {
      await garderGenerationCoupee(ctx, rec, workingMessages, turn);
      hardIter += 1;
      stop = await arretMur();
      continue;
    }
    if (turn.outcome === "retry") continue;
    if (turn.outcome === "retry_counted") {
      hardIter += 1;
      continue;
    }
    if (turn.outcome === "stop_empty") {
      stop = "empty_choices";
      break;
    }
    if (turn.outcome === "fatal")
      return finishOnError(ctx, rec, resume, { ...turn, iteration, effectiveIter, hardIter });

    const { live, usage, finish, toolCalls, iterThinking } = turn;
    let iterClean = turn.iterClean;
    if (finish === "length" && toolCalls.length) {
      await live.flush();
      stop = await trunc.cut(NATIF.name, ctx, rec, workingMessages, { usage, iterClean, iteration });
      hardIter += 1;
      continue;
    }
    let channel: ChannelSpec;
    let prepared: PreparedCall[];
    if (finish === "tool_calls" || toolCalls.length) {
      channel = NATIF;
      prepared = await openNativeRound(ctx, rec, workingMessages, { ...turn, iteration });
    } else {
      const reply = await classifyTextReply(ctx, live, iterClean, iteration);
      const rawText = reply.rawText;
      iterClean = reply.iterClean;
      const legacy = reply.calls;
      if (finish === "length" && (legacy || reply.appelOuvert)) {
        await live.flush();
        stop = await trunc.cut(TEXTE.name, ctx, rec, workingMessages, {
          usage,
          iterClean,
          iteration,
          citationPossible: reply.appelOuvert,
        });
        hardIter += 1;
        continue;
      }
      let relance: boolean;
      [relance, malformedRetry] = await relaunchUnparsedCall(rec, workingMessages, reply, {
        live,
        iterThinking,
        iteration,
        malformedRetry,
      });
      if (relance) {
        hardIter += 1;
        continue;
      }
      if (!legacy) {
        if (await resume.plan(ctx, { ...turn, iterClean, gaugeCtxTotal: rec.gaugeCtxTotal, iteration })) {
          hardIter += 1;
          continue;
        }
        return finishOk(ctx, rec, resume, workingMessages, { ...turn, rawText, iteration, effectiveIter });
      }
      malformedRetry = 0;
      channel = TEXTE;
      prepared = openTextRound(ctx, rec, workingMessages, {
        rawText,
        calls: legacy,
        finish,
        iteration,
        iterThinking,
      });
    }
    trunc.reset();
    resume.resetChain();
    await arretSiSuspendu();
    const issue = await runToolBatch(channel, ctx, rec, deps, workingMessages, prepared, {
      iteration,
      cycle,
    });
    if (issue.cycleHardStopped) stop = "cycle";
    hardIter += 1;
    if (issue.hadSuccess) {
      effectiveIter += 1;
      malformedRetry = 0;
      cycle.onProductive();
    } else
      log.info(
        `[run_chat_multi_mcp] iter ${iteration} (${channel.name}) not productive — effective_iter stays ` +
          `at ${effectiveIter}/${budget} (hard ${hardIter}/${capDur})`,
      );
    injecterPointEtape(channel === NATIF);
  }
  poserMessagesParent();
  return finishOnLimit(ctx, rec, resume, deps, workingMessages, { effectiveIter, hardIter, stop });
}
