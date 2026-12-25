// SPDX-License-Identifier: MIT
/** apps/core/src/loop/sortie.ts — les trois sorties d'un run : réponse finale, limite atteinte (tour de synthèse sans outils), erreur ; métriques et registre d'usage. */
import { config } from "@elpis/config";
import { estErreurAnnulation } from "@elpis/common";
import type { Dict } from "@elpis/common";

import { contentText, reasoningContent } from "../context/history-message";
import { indexPrunedToolOutputs } from "../context/compresseur";
import { fitContext, pruneDue, selectPruneKeys } from "../context/elagage";
import { compactionGate, resolveThreshold } from "../context/porte-compaction";
import { currentTarget } from "../llm/cible";
import { measureThinkingTokens } from "../llm/jetons-raisonnement";
import { currentEngine } from "../llm/moteurs";
import { readReportedTimings, readReportedUsage } from "../llm/usage";
import { KIND_REFUSED, llmErrorUserMessage, LLMFailure } from "../llm/reprises";
import { noterObservation } from "../llm/sonde-moteur";
import { journal } from "../journal";
import { stripToolCallMarkup } from "./analyse-appels";
import { extractThinking } from "./chat-commun";
import { emit } from "./evenements";
import { calculateMetrics } from "./metriques";
import { logMetric, portVisionBureau, recordTurnUsage } from "./ports";
import { reconcileThinkingContent } from "./reconciliation-raisonnement";
import type { ResumeState } from "./reprise";
import { clipThinkingHistory } from "./run";
import type { LoopDeps, RunContext, RunRecord } from "./run";
import type { LiveText } from "./texte-direct";
import { usageRequeteCoupee } from "./usage-requete";
import type { FluxCoupe } from "./usage-requete";

const log = journal("boucle.sortie");

export const MARKUP_ONLY_REPLY =
  "Ma dernière réponse était une tentative d'appel d'outil mal formée, qui n'a pas pu être exécutée. Relancez la " +
  "demande, au besoin en la reformulant.";

const MAX_STEPS_WRAPUP =
  "[SYSTEM] MAXIMUM STEPS REACHED. The step budget for this task is exhausted and tools are disabled for this turn. " +
  "Respond with TEXT ONLY: state that the step limit was reached, summarize concisely what was actually accomplished " +
  "(real results only), list what remains to be done, and recommend the next action. Do not attempt any tool call.";

const WRAPUP_BY_KIND: Readonly<Record<string, string>> = {
  wrap_up:
    "[SYSTEM] WRAP-UP REQUESTED. Your parent agent asked you to conclude now (the step and time budgets were NOT " +
    "exhausted) and tools are disabled for this turn. Respond with TEXT ONLY: summarize concisely what was actually " +
    "accomplished (real results only), list what remains to be done, and recommend the next action. Do not attempt " +
    "any tool call.",
  wallclock:
    "[SYSTEM] TIME BUDGET REACHED. The wall-clock budget for this task ran out (the step budget was NOT exhausted) " +
    "and tools are disabled for this turn. Respond with TEXT ONLY: state that the time limit was reached, summarize " +
    "concisely what was actually accomplished (real results only), list what remains to be done, and recommend the " +
    "next action. Do not attempt any tool call.",
  ctx_saturated:
    "[SYSTEM] CONTEXT SATURATED. Your tool calls kept being cut off mid-emission, so the loop stopped (the step " +
    "budget was NOT exhausted). Tools are disabled for this turn. Respond with TEXT ONLY: state that the context " +
    "filled up, summarize concisely what was actually accomplished (real results only), list what remains to be " +
    "done, and recommend the next action — restarting from a fresh, narrower request is usually the fix. Do not " +
    "attempt any tool call.",
  gen_cap:
    "[SYSTEM] OUTPUT LENGTH LIMIT. Your tool calls kept being cut off by the generation length limit (the context " +
    "window is NOT full and the step budget was NOT exhausted), so the loop stopped. Tools are disabled for this " +
    "turn. Respond with TEXT ONLY: state that the tool calls were too long for the output limit, summarize concisely " +
    "what was actually accomplished (real results only), list what remains to be done, and recommend the next action " +
    "— split large writes into several smaller calls. Do not attempt any tool call.",
  hard:
    "[SYSTEM] TOO MANY FAILED STEPS. The loop stopped on its failed-iteration guard, not on the step budget: too many " +
    "tool calls in a row returned errors. Tools are disabled for this turn. Respond with TEXT ONLY: state that the " +
    "run was stopped after repeated tool failures, quote the decisive error, summarize what was actually accomplished " +
    "(real results only), list what remains, and recommend the next action. Do not attempt any tool call.",
};

export type SortieRun = [string, Dict[], Dict];

/** Forme de comparaison d'un raisonnement : blancs repliés. */
function normThinking(text: string): string {
  return text.trim().split(/\s+/).join(" ");
}

function modeleDe(ctx: RunContext): string {
  return ctx.c.model || config.LLAMA_MODEL;
}

function effacerCapture(ctx: RunContext): void {
  try {
    portVisionBureau()?.clearLastScreenshotFor(`${ctx.c.username}:${ctx.c.chatKeySuffix}`);
  } catch (e) {
    log.debug(`capture non libérée : ${String(e)}`);
  }
}

/** Élagage de fin de tour : marques du run et de la passe finale, émises en `prune_state` (best-effort, l'annulation remonte). */
async function elagageFinDeTour(ctx: RunContext, rec: RunRecord, workingMessages: Dict[]): Promise<void> {
  const { onEvent, signal, thinkingMode } = ctx.c;
  try {
    const threshold = ctx.c.compactionThreshold ?? resolveThreshold();
    const { triggerTokens } = compactionGate(rec.ctxSize, { thinkingMode, threshold });
    const nouvelles = pruneDue(rec.lastUsage.prompt, triggerTokens)
      ? await rec.guardCancel(
          onEvent,
          selectPruneKeys(workingMessages, {
            ctxSize: rec.ctxSize,
            modelId: modeleDe(ctx) || null,
            alreadyMarked: rec.runPruneKeys,
            triggerTokens,
            signal,
          }),
          signal,
        )
      : [];
    const fraiches = nouvelles.filter((k) => !rec.runPruneKeys.has(k));
    if (fraiches.length)
      await rec.guardCancel(
        onEvent,
        indexPrunedToolOutputs(workingMessages, fraiches, ctx.c.username, ctx.c.chatId),
        signal,
      );
    const toutes = [...rec.pruneKeysNew, ...fraiches];
    if (toutes.length)
      await rec.guardCancel(onEvent, emit(onEvent, { type: "prune_state", keys: toutes }), signal);
  } catch (e) {
    if (estErreurAnnulation(e) || signal?.aborted) throw e;
    log.debug(`[run_chat_multi_mcp] select_prune_keys a échoué (best-effort) : ${String(e)}`);
  }
}

function usageCumule(rec: RunRecord): Dict {
  return {
    cache_read_input_tokens: rec.cumulCacheRead,
    cache_creation_input_tokens: rec.cumulCacheCreation,
    tool_input_tokens: rec.cumulToolIn,
  };
}

function mesurerRaisonnement(ctx: RunContext, rec: RunRecord, texte: string): Promise<[number, boolean]> {
  return rec.guardCancel(
    ctx.c.onEvent,
    measureThinkingTokens(texte, {
      modelId: modeleDe(ctx),
      reasoning: rec.cumulReasoning,
      outputTokens: rec.cumulOut,
    }),
    ctx.c.signal,
  );
}

/** Une réponse peut finir dans le canal de réflexion (parseur du moteur), jamais dans les blocs de réflexion de Claude. */
function reponsePiegeable(): boolean {
  return currentTarget().wire !== "anthropic";
}

/** Réponse finale (aucun appel d'outil) : balisage cité dans la prose gardé tel quel, réponse sans prose remplacée, réponse piégée promue, queue émise, métriques et usage. */
export async function finishOk(
  ctx: RunContext,
  rec: RunRecord,
  resume: ResumeState,
  workingMessages: Dict[],
  o: {
    live: LiveText;
    msg: Dict;
    rawText: string;
    finish: string;
    iterThinking: string;
    iteration: number;
    effectiveIter: number;
  },
): Promise<SortieRun> {
  const { onEvent, startTime, signal } = ctx.c;
  const coupe = o.finish === "length";
  const streame = o.live.parts.join("");
  const raisonnementFinal = (reasoningContent(o.msg) ?? "").trim();
  let finalThinking: string;
  let finalClean: string;
  if (raisonnementFinal) [finalThinking, finalClean] = [raisonnementFinal, o.rawText];
  else
    [finalThinking, finalClean] = o.rawText
      ? extractThinking(o.rawText, { truncated: coupe })
      : ["", o.rawText];
  if (finalThinking && !new Set(rec.allThinking.map(normThinking)).has(normThinking(finalThinking))) {
    rec.allThinking.push(finalThinking);
    clipThinkingHistory(rec.allThinking);
    await emit(onEvent, { type: "thinking_content", text: finalThinking });
  }
  let answerReasoning = finalThinking;
  if (streame) {
    const [stThink, stClean] = extractThinking(streame, { truncated: coupe });
    answerReasoning ||= stThink;
    if (stThink) noterObservation(currentEngine(), "reflexion_en_ligne");
    if (stThink && !new Set(rec.allThinking.map(normThinking)).has(normThinking(stThink))) {
      rec.allThinking.push(stThink);
      clipThinkingHistory(rec.allThinking);
    }
    finalClean = stClean || finalClean || o.rawText || "";
  } else finalClean = finalClean || o.rawText || "";
  const avantNettoyage = finalClean;
  const sansBalisage = stripToolCallMarkup(finalClean);
  if (sansBalisage !== avantNettoyage) noterObservation(currentEngine(), "outils_en_texte");
  if (sansBalisage !== avantNettoyage)
    log.warn(
      `[run_chat_multi_mcp] markup d'appel d'outil dans la réponse finale, non exécuté (iter ${o.iteration}, model=${modeleDe(ctx)}) — le modèle l'a cité ou a émis un tool call en TEXTE non capté par le canal natif. Vérifier que llama-server tourne avec --jinja + un chat template tool-aware.`,
    );
  finalClean = sansBalisage ? avantNettoyage.trim() : sansBalisage;
  let allThinkingText = rec.allThinking.join("\n\n");
  let truncatedInThink = false;
  if (!(finalClean || "").trim() && (o.iterThinking || "").trim() && (coupe || reponsePiegeable())) {
    let [, promu] = reconcileThinkingContent(o.iterThinking, finalClean, {
      hadToolCalls: false,
      finish: o.finish,
    });
    if (promu) promu = stripToolCallMarkup(promu);
    if (promu) {
      finalClean = promu;
      answerReasoning = "";
      if (rec.allThinking.length && rec.allThinking[rec.allThinking.length - 1] === o.iterThinking)
        rec.allThinking.pop();
      allThinkingText = rec.allThinking.join("\n\n");
      await emit(onEvent, { type: "thinking_content", text: "" });
      log.warn(
        `[run_chat_multi_mcp] réponse finale piégée dans le thinking — promue en réponse visible (chars=${finalClean.length}, iter ${o.iteration}).`,
      );
    } else {
      truncatedInThink = true;
      log.warn(
        `[run_chat_multi_mcp] raisonnement non promu en réponse (finish=${o.finish}, ${(o.iterThinking || "").length} chars) — thinking gardé, Continuer armé (iter ${o.iteration}).`,
      );
    }
  }
  if (!(finalClean || "").trim() && !truncatedInThink && (avantNettoyage || "").trim()) {
    log.warn(
      `[run_chat_multi_mcp] réponse finale réduite à du balisage d'appel d'outil non exécutable (iter ${o.iteration}) — message de repli rendu à la place du brut.`,
    );
    finalClean = MARKUP_ONLY_REPLY;
  }
  if (finalClean && onEvent) {
    try {
      await o.live.emitRest(finalClean, { replaceOnDivergence: true });
    } catch (e) {
      if (estErreurAnnulation(e) || signal?.aborted) await rec.emitPartialSnapshot(onEvent);
      throw e;
    }
  }
  const [thinkTok, thinkEst] = await mesurerRaisonnement(ctx, rec, allThinkingText);
  const metrics = calculateMetrics(
    {
      usage: {
        prompt_tokens: rec.cumulIn,
        completion_tokens: rec.cumulOut,
        cache_read_input_tokens: rec.cumulCacheRead,
        cache_creation_input_tokens: rec.cumulCacheCreation,
        tool_input_tokens: rec.cumulToolIn,
      },
      timings: rec.lastTimings,
      model: modeleDe(ctx),
      thinking: allThinkingText,
      thinking_tokens: thinkTok,
      thinking_tokens_estimated: thinkEst,
    },
    Date.now() / 1000 - startTime,
  );
  Object.assign(metrics, { input_tokens: rec.cumulIn, output_tokens: rec.cumulOut });
  metrics["submitted_input_tokens"] = rec.cumulIn;
  metrics["iterations"] = o.effectiveIter;
  metrics["finish_reason"] = o.finish;
  metrics["truncated"] = Boolean(o.finish === "length" && ((finalClean || "").trim() || truncatedInThink));
  metrics["truncated_in_think"] = truncatedInThink;
  metrics["think_resumes"] = resume.thinkCount;
  if (resume.contentCount) metrics["content_resumes"] = resume.contentCount;
  metrics["last_prompt_tokens"] = rec.lastUsage.promptUnknown ? null : rec.lastUsage.prompt;
  metrics["last_completion_tokens"] = rec.lastUsage.completionUnknown ? null : rec.lastUsage.completion;
  if (allThinkingText) metrics["thinking"] = allThinkingText;
  const reasoningKept = truncatedInThink ? "" : stripToolCallMarkup(answerReasoning).trim();
  if (reasoningKept && (finalClean || "").trim()) metrics["final_reasoning"] = reasoningKept;

  const modeleReel = modeleDe(ctx);
  recordTurnUsage({
    model: modeleReel,
    path: "tools",
    inputTokens: rec.cumulIn,
    outputTokens: rec.cumulOut,
    submittedTokens: rec.cumulIn,
    thinkingTokens: thinkTok,
    usage: usageCumule(rec),
    cacheReportedCalls: rec.cumulCacheReported,
    cacheHitCalls: rec.cumulCacheHits,
    durationMs: Math.trunc((Date.now() / 1000 - startTime) * 1000),
    iterations: o.effectiveIter,
    status: "ok",
  });
  rec.usageNote({ effectiveIter: o.effectiveIter, model: modeleDe(ctx), recorded: true });
  const debit = Number(metrics["write_tps"] ?? 0);
  if (debit > 0) logMetric("write_tps", debit, { model: modeleReel });
  logMetric("llm_latency", Date.now() / 1000 - startTime, { model: modeleReel });
  logMetric("llm_tool_iterations", o.effectiveIter, { model: modeleReel });
  effacerCapture(ctx);
  const historique = rec.deltaSnapshot();
  if (historique.length) {
    metrics["tool_history"] = historique;
    metrics["tool_history_delta"] = true;
  }
  await elagageFinDeTour(ctx, rec, workingMessages);
  return [finalClean, rec.events, metrics];
}

interface CausesArret {
  effectiveIter: number;
  hardIter: number;
  wallclockStop: boolean;
  /** Conclusion demandée par le parent d'un enfant en fond (`task_send` wrap_up). */
  wrapUpStop: boolean;
  ctxSaturatedStop: boolean;
  genCapStop: boolean;
  cycleHardStopped: boolean;
  emptyChoicesStop: boolean;
}

/** Sortie sans réponse finale : cause réelle, `tool_limit`, tour de synthèse sans outils, filets de message, métriques et usage. */
export async function finishOnLimit(
  ctx: RunContext,
  rec: RunRecord,
  resume: ResumeState,
  deps: LoopDeps,
  workingMessages: Dict[],
  a: CausesArret,
): Promise<SortieRun> {
  const { onEvent, model, username, chatId, samplingOverride, toolsPayload, startTime, signal } = ctx.c;
  const budget = ctx.c.effectiveIterBudget;
  const capDur = ctx.c.hardIterCap;
  const cause = a.wrapUpStop
    ? "wrap_up"
    : a.wallclockStop
      ? "wallclock"
      : a.ctxSaturatedStop
        ? "ctx_saturated"
        : a.genCapStop
          ? "gen_cap"
          : a.cycleHardStopped
            ? "cycle"
            : a.emptyChoicesStop
              ? "empty_choices"
              : a.effectiveIter >= budget
                ? "steps"
                : "hard";
  const genre = cause === "hard" ? "hard" : "effective";
  if (cause === "steps")
    log.warn(
      `[run_chat_multi_mcp] Limite EFFECTIVE atteinte : ${a.effectiveIter} itérations productives sur ${a.hardIter} total (budget ${budget}, hard cap ${capDur}).`,
    );
  else if (cause === "hard")
    log.warn(
      `[run_chat_multi_mcp] Limite HARD atteinte (boucle improductive) : ${a.hardIter}/${capDur} hard, seulement ${a.effectiveIter}/${budget} effectives — modèle probablement coincé sur des appels d'outil échoués en cascade.`,
    );
  else
    log.warn(
      `[run_chat_multi_mcp] Sortie forcée (${cause}) : ${a.effectiveIter}/${budget} itérations productives, ${a.hardIter}/${capDur} dures — budget d'étapes NON épuisé.`,
    );
  const appelsFaits = rec.runToolHistory.filter((m) => m["role"] === "tool").length;
  await emit(onEvent, {
    type: "tool_limit",
    iterations: a.effectiveIter,
    effective_iterations: a.effectiveIter,
    hard_iterations: a.hardIter,
    hard_iterations_max: capDur,
    max_iterations: ctx.c.maxIter,
    tool_calls_done: appelsFaits,
    reason: a.emptyChoicesStop ? "empty_choices" : "max_iter_reached",
    limit_kind: genre,
    stop_reason: cause,
  });

  let synthese = "";
  let syntheseCoupee = false;
  const consigne =
    (WRAPUP_BY_KIND[cause] ?? MAX_STEPS_WRAPUP) + (ctx.c.wrapupSuffix ? `\n${ctx.c.wrapupSuffix}` : "");
  let dernierUsage = rec.lastUsage;
  /** Synthèse coupée (délai dur, annulation) : son usage tel que le flux l'a vu rapporté par le moteur. */
  const coupee: { flux: FluxCoupe | null; envoyee: boolean } = { flux: null, envoyee: false };
  if (
    !a.cycleHardStopped &&
    (appelsFaits > 0 || a.wallclockStop || a.wrapUpStop) &&
    !(ctx.c.isCancelled && ctx.c.isCancelled())
  ) {
    try {
      const outilsTok = rec.toolsTokCounted ? Math.trunc(rec.toolsTokCounted[0]) : 0;
      const msgs = await fitContext([...workingMessages, { role: "user", content: consigne }], {
        ctxSize: rec.ctxSize,
        modelId: modeleDe(ctx) || null,
        thinkingMode: false,
        toolsFixedTokens: outilsTok,
        statsOut: {},
        dropFloor: rec.budgetDropFloor,
        pruneKeys: rec.runPruneKeys,
        signal,
      });
      const brut = await ctx.appelLLM(() => {
        coupee.envoyee = true;
        return deps.stream(msgs, toolsPayload, {
          modelOverride: model,
          userId: username,
          onContentToken: (t) => ctx.c.surTexteSynthese?.(t),
          surFluxCoupe: (f) => {
            coupee.flux = f;
          },
          isCancelled: ctx.c.isCancelled,
          signal,
          samplingOverride,
          // Claude API: a request that turns thinking off no longer reads the cached messages.
          thinkingMode: ctx.c.thinkingMode && currentTarget().wire === "anthropic",
          chatId,
          ...ctx.optionsSlot(),
          toolChoice: "none",
        });
      }, signal);
      const usage = readReportedUsage(brut["usage"]);
      if (usage.prompt > 0) dernierUsage = usage;
      rec.cumulIn += usage.prompt;
      rec.cumulOut += usage.completion;
      rec.cumulCacheRead += usage.cacheRead;
      rec.cumulCacheCreation += usage.cacheCreation;
      rec.compterRequete(usage, readReportedTimings(brut["timings"]));
      rec.noteToolInput(msgs, toolsPayload, modeleDe(ctx), usage.prompt);
      rec.usageNote({ effectiveIter: a.effectiveIter, model: modeleDe(ctx) });
      if (usage.reasoning !== null) rec.cumulReasoning = (rec.cumulReasoning ?? 0) + usage.reasoning;
      const choix = ((Array.isArray(brut["choices"]) && brut["choices"].length ? brut["choices"] : [{}])[0] ||
        {}) as Dict;
      const msg = (choix["message"] || {}) as Dict;
      syntheseCoupee = brut["partial"] === true || choix["finish_reason"] === "length";
      const [pensee, texte] = extractThinking(contentText(msg["content"]).trim());
      if (pensee) {
        rec.allThinking.push(pensee);
        clipThinkingHistory(rec.allThinking);
      }
      synthese = stripToolCallMarkup(texte).trim();
      if (synthese && onEvent) await emit(onEvent, { type: "content_token", text: synthese });
    } catch (e) {
      if (estErreurAnnulation(e) || signal?.aborted) {
        if (coupee.envoyee) rec.noterCoupee(usageRequeteCoupee(coupee.flux));
        await rec.emitPartialSnapshot(onEvent);
        throw e;
      }
      log.warn(
        `[run_chat_multi_mcp] tour de synthèse max-steps échoué (${String(e).slice(0, 160)}) — retour au partiel historique`,
      );
      synthese = "";
    }
  }

  let partiel = synthese;
  if (!partiel) partiel = (resume.pendingContent || "").trim() || rec.lastAssistantText();
  if (partiel) partiel = stripToolCallMarkup(partiel);
  const vide = (): boolean => !(partiel || "").trim();
  if (a.cycleHardStopped && vide())
    partiel =
      "Je me suis arrêté : la même action s'est répétée plusieurs fois sans que l'écran change (boucle détectée). " +
      "Vérifie l'état réel de la cible (fenêtre active, élément réellement cliquable), puis dis-moi comment procéder.";
  if (a.ctxSaturatedStop && vide())
    partiel =
      "Le contexte du modèle est saturé : mes appels d'outils ont été coupés plusieurs fois de suite, je m'arrête pour " +
      "préserver la conversation. Compactez la conversation ou ouvrez un nouveau chat pour continuer.";
  if (a.genCapStop && vide())
    partiel =
      "Mes appels d'outils ont été coupés plusieurs fois de suite par le plafond de génération — le contexte, lui, " +
      "n'est pas plein. Je m'arrête pour ne pas boucler. Relancez avec « Reprendre » en demandant des écritures plus " +
      "courtes (plusieurs appels), ou relevez max_tokens dans les réglages de génération.";
  if (a.emptyChoicesStop && vide())
    partiel =
      "Le moteur a renvoyé plusieurs réponses vides d'affilée : je m'arrête pour ne pas boucler. Le travail déjà " +
      "effectué est conservé — relancez avec « Continuer ».";
  if (a.wrapUpStop && vide())
    partiel =
      "My parent asked me to wrap up before I could write my report." +
      (appelsFaits ? ` ${appelsFaits} tool call(s) succeeded.` : "") +
      " The work is not finished: resume this agent with its task_id to continue.";
  if (vide()) {
    const outils = appelsFaits ? ` ${appelsFaits} appel(s) d'outil ont abouti.` : "";
    const constat = a.wallclockStop
      ? "J'ai atteint le budget de temps de la tâche"
      : genre === "hard"
        ? `Je me suis arrêté après trop d'appels d'outils en échec d'affilée (${a.hardIter} tentatives pour seulement ${a.effectiveIter} tour(s) utile(s))`
        : `J'ai atteint la limite d'itérations d'outils (${a.effectiveIter}/${ctx.c.maxIter} tours)`;
    const suite =
      "Le travail n'est pas terminé : utilisez « Reprendre » pour continuer là où je me suis arrêté" +
      (genre === "hard" ? "." : ", ou augmentez le budget d'itérations dans les réglages de génération.");
    partiel = `${constat} avant de pouvoir rédiger ma réponse.${outils} ${suite}`;
  }
  const metrics: Dict = {
    tool_limit_reached: true,
    tool_limit_iters: a.hardIter,
    tool_limit_effective_iters: a.effectiveIter,
    tool_limit_max: ctx.c.maxIter,
    tool_limit_calls: appelsFaits,
    tool_limit_kind: genre,
    tool_limit_stop_reason: cause,
    max_steps_wrapup: Boolean(synthese),
    last_prompt_tokens: dernierUsage.prompt,
    last_completion_tokens: dernierUsage.completion,
    input_tokens: rec.cumulIn,
    submitted_input_tokens: rec.cumulIn,
    output_tokens: rec.cumulOut,
    ...(rec.cumulCacheRead ? { cache_read_input_tokens: rec.cumulCacheRead } : {}),
    ...(rec.cumulCacheCreation ? { cache_creation_input_tokens: rec.cumulCacheCreation } : {}),
    ...(rec.cumulToolIn ? { tool_input_tokens: rec.cumulToolIn } : {}),
  };
  const pensees = rec.allThinking.length ? rec.allThinking.join("\n\n") : "";
  const [thinkTok, thinkEst] = await mesurerRaisonnement(ctx, rec, pensees);
  metrics["thinking_tokens"] = thinkTok;
  metrics["response_tokens"] = Math.max(0, rec.cumulOut - thinkTok);
  metrics["thinking_tokens_estimated"] = thinkEst;
  if (rec.allThinking.length) metrics["thinking"] = pensees;
  if (a.ctxSaturatedStop) metrics["context_saturated"] = true;
  if (a.genCapStop) metrics["gen_cap_stop"] = true;
  if (synthese && syntheseCoupee) {
    metrics["truncated"] = true;
    metrics["max_steps_wrapup_truncated"] = true;
  }
  if (a.emptyChoicesStop) {
    metrics["empty_choices_stop"] = true;
    metrics["truncated"] = true;
  }
  const historique = rec.deltaSnapshot();
  if (historique.length) {
    metrics["tool_history"] = historique;
    metrics["tool_history_delta"] = true;
  }
  await elagageFinDeTour(ctx, rec, workingMessages);
  effacerCapture(ctx);
  recordTurnUsage({
    model: modeleDe(ctx),
    path: "tools",
    inputTokens: rec.cumulIn,
    outputTokens: rec.cumulOut,
    submittedTokens: rec.cumulIn,
    thinkingTokens: thinkTok,
    usage: usageCumule(rec),
    cacheReportedCalls: rec.cumulCacheReported,
    cacheHitCalls: rec.cumulCacheHits,
    durationMs: Math.trunc((Date.now() / 1000 - startTime) * 1000),
    iterations: a.effectiveIter,
    status: "tool_limit",
    errorKind: genre,
  });
  rec.usageNote({ effectiveIter: a.effectiveIter, model: modeleDe(ctx), recorded: true });
  return [partiel, rec.events, metrics];
}

/** Sortie d'erreur (appel LLM en échec après les récupérations) : `error` actionnable, partiel du run, métriques et usage. */
export async function finishOnError(
  ctx: RunContext,
  rec: RunRecord,
  resume: ResumeState,
  o: {
    error: unknown;
    errKind: string | null;
    live: LiveText;
    thinkingParts: string[];
    iteration: number;
    effectiveIter: number;
    hardIter: number;
  },
): Promise<SortieRun> {
  const { onEvent, startTime } = ctx.c;
  const budget = ctx.c.effectiveIterBudget;
  const e = o.error;
  const texte = e instanceof LLMFailure ? e.message : llmErrorUserMessage(e);
  const detail =
    e instanceof LLMFailure
      ? e.detail
      : `${e instanceof Error ? e.name : typeof e}: ${Array.from(e instanceof Error ? e.message : String(e))
          .slice(0, 300)
          .join("")}`;
  await emit(onEvent, {
    type: "error",
    text: `${texte} La réponse partielle est conservée.`,
    detail,
    kind: o.errKind,
    iteration: `${Math.min(o.effectiveIter + 1, budget)}/${budget}`,
    hard_iteration: `${o.hardIter + 1}/${ctx.c.hardIterCap}`,
  });
  // A declined reply's partial output is discarded, as the providers ask.
  const flux = o.errKind === KIND_REFUSED ? "" : o.live.parts.join("");
  let partiel = ((resume.pendingContent || "") + flux).trim();
  if (!partiel) partiel = rec.lastAssistantText();
  if (partiel) partiel = stripToolCallMarkup(partiel);
  const metrics: Dict = {
    input_tokens: rec.cumulIn,
    submitted_input_tokens: rec.cumulIn,
    output_tokens: rec.cumulOut,
    last_prompt_tokens: rec.lastUsage.prompt,
    last_completion_tokens: rec.lastUsage.completion,
    model: modeleDe(ctx),
    iterations: o.effectiveIter,
    tool_iterations: o.iteration,
    ended_with_error: true,
    thinking: [...rec.allThinking, o.thinkingParts.join("")].filter((p) => p).join("\n\n"),
    truncated: Boolean(partiel),
  };
  const historique = rec.deltaSnapshot();
  if (historique.length) {
    metrics["tool_history"] = historique;
    metrics["tool_history_delta"] = true;
  }
  if (rec.pruneKeysNew.length) await emit(onEvent, { type: "prune_state", keys: [...rec.pruneKeysNew] });
  effacerCapture(ctx);
  let thinkTok = 0;
  try {
    [thinkTok] = await mesurerRaisonnement(ctx, rec, rec.allThinking.join("\n\n"));
  } catch (err) {
    if (estErreurAnnulation(err) || ctx.c.signal?.aborted) throw err;
    log.debug(`measure_thinking_on_error : ${String(err)}`);
  }
  recordTurnUsage({
    model: modeleDe(ctx),
    path: "tools",
    inputTokens: rec.cumulIn,
    outputTokens: rec.cumulOut,
    submittedTokens: rec.cumulIn,
    thinkingTokens: thinkTok,
    usage: usageCumule(rec),
    cacheReportedCalls: rec.cumulCacheReported,
    cacheHitCalls: rec.cumulCacheHits,
    durationMs: Math.trunc((Date.now() / 1000 - startTime) * 1000),
    iterations: o.effectiveIter,
    status: "aborted",
    errorKind: o.errKind ?? "",
  });
  rec.usageNote({ effectiveIter: o.effectiveIter, model: modeleDe(ctx), recorded: true });
  return [partiel, rec.events, metrics];
}
