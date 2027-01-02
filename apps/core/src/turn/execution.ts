// SPDX-License-Identifier: MIT
/** apps/core/src/turn/execution.ts — a turn: generator of the stream events and its worker (model state, tool loop, title, saving the turn or the partial, `final`), then detaching or closing the run. */
import {
  CancelledError,
  estDict,
  bestEffort,
  estErreurAnnulation,
  warnThrottled,
  safeSlice,
  pauseSeconds,
} from "@elpis/common";
import type { Dict } from "@elpis/common";
import { config } from "@elpis/config";
import type { Base } from "@elpis/db";

import { generateChatTitle } from "../loop/appels-uniques";
import { runChatMultiMcp } from "../loop/orchestrateur";
import type { OptionsRun } from "../loop/orchestrateur";
import { logMetric, tokenHex } from "../loop/ports";
import type { SortieRun } from "../loop/sortie";
import {
  archiveChatsBeyondCap,
  finalizeTurnMeta,
  getChat,
  isChatSaveRefusal,
  setTitleIfDefault,
  SUFFIXE_LLM_MAX,
  unarchiveChat,
} from "../chat/stockage";
import {
  buildStateSystemMessage,
  extractCompressionState,
  stripSummaryMessages,
} from "../context/etat-compression";
import { currentRun, runScope } from "../executions/registre";
import { embedChartConfigs } from "../charts/incrustation";
import { journal } from "../journal";
import { accountLanguage, inLanguage, t } from "../language";
import type { LlmTarget } from "../llm/cible";
import { useLlmTarget } from "../llm/cible";
import { getModelContextSize } from "../llm/modeles";
import { engineForTarget } from "../llm/moteurs";
import { broadcast } from "../llm/ports";
import { etatFile } from "../llm/scheduler/process";
import { LLMFailure, llmErrorKind } from "../llm/reprises";
import { usageScope } from "../observability/usage-contexte";
import type { OutilIntegre } from "../tools/catalogue";
import { buildImageBuiltinTools } from "../tools/builtin/image";
import { buildQuestionBuiltinTool } from "../tools/builtin/question";
import { buildAgentBuiltinTool } from "../tools/builtin/agent-save";
import { buildRoutineBuiltinTool } from "../tools/builtin/routine";
import { buildTaskBuiltinTool } from "../tools/builtin/task";
import { reclamerVerrou } from "./admission";
import {
  clearChatCancellation,
  isChatCancelled,
  isRunCancelled,
  markChatCancelled,
  registerChatTask,
  unregisterChatTask,
} from "./etat";
import {
  drainCoalesced,
  dropEventAfterCancel,
  FileEvenements,
  startLoadWatch,
  stopLoadWatch,
} from "./evenements";
import { countOf, nonEmptyList, wholeNumber } from "./fields";
import { CANCEL_PLACEHOLDER, compactionPourMessage, fcMerge } from "./historique";
import { erreurPourMessage, erreurPropre, JournalEtapes } from "./journal-etapes";
import { marquerAnnonce, RunJournal } from "./journal-run";
import {
  CONTINUE_ADDITIVE_METRICS,
  messageAssistant,
  messagePartiel,
  persistTurn,
  planModeShouldEnd,
  suffixeQuestion,
} from "./persistance";
import type { ContextUsageSnapshot } from "./persistance";
import { jobsTour } from "./ports-jobs";
import { agentMcpConfigs, suffixeDeQuestion } from "./preparation";
import type { PersistBaseline, TurnPlan, TurnResources } from "./preparation";

const log = journal("uvicorn.error");

const CLOTURE_S = 10.0;

const court = (s: string): string => Array.from(s).slice(0, 12).join("");

/** Test substitution points (clock, loop, title, model state and its load watch, window). */
export interface ReglagesExecution {
  dormir: (s: number, signal?: AbortSignal) => Promise<void>;
  boucle: (o: OptionsRun) => Promise<SortieRun>;
  titre: typeof generateChatTitle;
  etatFile: (model: string | null, target: LlmTarget) => Promise<Dict>;
  loadWatch: typeof startLoadWatch;
  contexteModele: (model: string) => Promise<number>;
}

/** Loggable cause of a failure: name, code and the first stack frames, never the message. */
function descriptionPanne(e: unknown): string {
  if (!(e instanceof Error)) return "non-error";
  const code = "code" in e && typeof e.code === "string" ? ` ${e.code}` : "";
  const frames = (e.stack ?? "")
    .split("\n")
    .filter((l) => l.trimStart().startsWith("at "))
    .slice(0, 3);
  return `${e.name}${code}${frames.length ? ` ${frames.map((l) => l.trim()).join(" | ")}` : ""}`;
}

/** Best-effort step in a flow where an abort is expected: an abort ends it quietly, any other failure is logged. */
async function bestEffortUnlessAborted<T>(label: string, fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await bestEffort(label, fn);
  } catch (e) {
    if (estErreurAnnulation(e)) return undefined;
    throw e;
  }
}

const DEFAUTS: ReglagesExecution = {
  dormir: pauseSeconds,
  boucle: runChatMultiMcp,
  titre: generateChatTitle,
  etatFile: (model, target) => etatFile(model, engineForTarget(target)),
  loadWatch: startLoadWatch,
  contexteModele: (model) => getModelContextSize(model),
};
let reglages: ReglagesExecution = { ...DEFAUTS };

export function reglerExecutionPourTests(r: Partial<ReglagesExecution> | null): void {
  reglages = r === null ? { ...DEFAUTS } : { ...reglages, ...r };
}

/** Detach the run rather than stop it when the stream closes: connection lost on a resumable turn, or one that already ran a tool; never on a Stop nor a finished turn. */
export function shouldDetachRun(o: {
  detachEnabled: boolean;
  taskDone: boolean;
  userStopped: boolean;
  toolsRan?: boolean;
}): boolean {
  if (o.taskDone || o.userStopped) return false;
  return o.detachEnabled || Boolean(o.toolsRan);
}

/** Context occupancy to push to the gauge: the last prompt sent, else the input of a single call; 0 = nothing reliable. */
export function kvGaugeUsedTokens(metrics: unknown): number {
  if (!estDict(metrics)) return 0;
  const last = wholeNumber(metrics["last_prompt_tokens"]);
  if (last !== null && last > 0) return last;
  if ("submitted_input_tokens" in metrics || metrics["tool_limit_reached"] === true) return 0;
  return Math.max(0, wholeNumber(metrics["input_tokens"]) ?? 0);
}

/** REAL context occupancy at the end of the turn (`{used, total, pct, model, ts}`), on an engine that announces its window; only `pct` is bounded. */
export async function ctxUsageSnapshot(
  metrics: unknown,
  model: string | null,
  target: LlmTarget,
): Promise<ContextUsageSnapshot | null> {
  if (!estDict(metrics) || !Object.keys(metrics).length || target.profil.capacites.contexte === "aucune")
    return null;
  const used = kvGaugeUsedTokens(metrics);
  if (used <= 0) return null;
  const total = Math.trunc(
    (await bestEffortUnlessAborted("[turn] model context size", () =>
      useLlmTarget(target, () => reglages.contexteModele(model || "")),
    )) || 0,
  );
  if (total <= 0) return null;
  return {
    used,
    total,
    pct: Math.min(100, Math.round((used / total) * 100)),
    model: safeSlice(model || "", 0, 120),
    ts: Date.now() / 1000,
  };
}

/** `final` event of the complete turn; `title` only if the title has just been (re)generated. */
export function payloadFinal(
  assistant: string,
  msg: Dict,
  thinkingText: string,
  metrics: Dict | null,
  o: {
    execId: string;
    chatId: string;
    planDone: boolean;
    titleWasGenerated: boolean;
    finalTitle: string;
    persisted: boolean;
    persistError: string | null;
  },
): Dict {
  const metMsg = estDict(msg["metrics"]) ? msg["metrics"] : {};
  const avec = estDict(metrics) && Object.keys(metrics).length > 0;
  const metriques: Dict | null = avec ? { ...metrics } : metrics;
  if (metriques) delete metriques["final_reasoning"];
  if (avec)
    for (const k of [...CONTINUE_ADDITIVE_METRICS, "segments", "thinking_tokens_estimated"])
      if (k in metMsg) metriques![k] = metMsg[k];
  const p: Dict = {
    type: "final",
    assistant,
    run_ids: nonEmptyList(msg["run_ids"]) ? msg["run_ids"] : [o.execId],
    ...(nonEmptyList(msg["files_changed"]) ? { files_changed: msg["files_changed"] } : {}),
    ...(nonEmptyList(msg["compactions"]) ? { compactions: msg["compactions"] } : {}),
    ...(typeof msg["pruned"] === "number" && msg["pruned"] !== 0 ? { pruned: msg["pruned"] } : {}),
    ...(nonEmptyList(msg["tool_images"]) ? { tool_images: msg["tool_images"] } : {}),
    ...(estDict(msg["tool_meta"]) ? { tool_meta: msg["tool_meta"] } : {}),
    chat_id: o.chatId,
    ...(o.planDone ? { plan_mode_done: true } : {}),
    ...(o.titleWasGenerated ? { title: o.finalTitle } : {}),
    metrics: metriques,
    thinking: "thinking" in msg ? msg["thinking"] : thinkingText,
    ...(typeof msg["reasoning_content"] === "string" ? { reasoning_content: msg["reasoning_content"] } : {}),
    tool_limit_reached: avec && metrics["tool_limit_reached"] === true,
    truncated: avec && (metrics["truncated"] === true || metrics["tool_limit_reached"] === true),
    truncated_in_think: avec && metrics["truncated_in_think"] === true,
    persisted: o.persisted,
  };
  if (!o.persisted && o.persistError) p["persist_error"] = o.persistError;
  return p;
}

/** State message a persisted turn starts with, from a `compression_state` event or the stored state; `null` without a summary. */
function stateMessage(st: Readonly<Dict>): Dict | null {
  const summary = st["summary_xml"];
  if (typeof summary !== "string" || summary === "") return null;
  const [round, covered, turns, ledger] = [
    st["round"],
    st["covered_turns"],
    st["turns_compressed"],
    st["ledger_block"],
  ];
  return buildStateSystemMessage(
    summary,
    countOf(round),
    wholeNumber(covered) ?? 0,
    typeof turns === "number" ? turns : null,
    typeof ledger === "string" ? ledger : "",
  );
}

/** `p` bounded to `s` seconds: `undefined` at the deadline; the timer falls with the race. */
async function auPlus<T>(p: Promise<T>, s: number): Promise<T | undefined> {
  const fin = new AbortController();
  try {
    return await Promise.race([p, reglages.dormir(s, fin.signal).then(() => undefined)]);
  } finally {
    fin.abort();
  }
}

/** Closes the run without detaching it: connection lost at work (Stop, wait for the unwinding) or normal end (lock released). */
async function cloturerRun(
  tache: Promise<void>,
  etat: { fini: boolean },
  controleur: AbortController,
  uid: number,
  chatId: string,
  finalSent: boolean,
): Promise<void> {
  const attendre = (): Promise<unknown> =>
    auPlus(
      tache.catch((e: unknown) => warnThrottled("[turn] worker closing", e)),
      CLOTURE_S,
    );
  if (finalSent && !etat.fini) await attendre();
  else if (!etat.fini) {
    markChatCancelled(uid, chatId);
    controleur.abort(new CancelledError("chat stream closed"));
    await attendre();
  }
  if (etat.fini) unregisterChatTask(uid, chatId, controleur);
  else {
    log.warn(
      `[chat_stream] worker still active 10 s after cancellation (user=${uid} chat=${chatId}) — ` +
        "presence kept until it really ends",
    );
    void tache.finally(() => unregisterChatTask(uid, chatId, controleur));
  }
}

interface DependancesExecution {
  readonly base: Base;
}

type RunOutcome = "done" | "cancelled" | "error";

/** Tells every page of the account that a run of this chat starts or ends. */
function announceRun(plan: TurnPlan, status: "started" | RunOutcome): void {
  const { userId: user_id, chatId: chat_id, runId: run_id, origin = "user" } = plan;
  broadcast({ type: "chat_run", data: { user_id, chat_id, run_id, origin, status } });
}

/** Events of the turn for the client: claims the reserved lock, starts the worker and drains its queue; on closing (end, or `signal`: client gone), detaches or closes the run. */
export async function* runTurn(
  dep: DependancesExecution,
  plan: TurnPlan,
  res: TurnResources,
  base: PersistBaseline,
  signal: AbortSignal,
): AsyncGenerator<Dict> {
  const db = dep.base;
  const { userId: uid, chatId, target, selectedModel } = plan;
  const claimed = reclamerVerrou(uid, chatId);
  let journalRun: RunJournal | null = null;
  if (plan.resumable) {
    try {
      const jmeta: Dict = {
        engine_key: target.connectorId ? `conn:${target.connectorId}` : "builtin",
        model: selectedModel || "",
        is_continue: plan.isContinue,
        base_count: plan.messages.length,
        user_message: safeSlice(plan.lastUserText || "", 0, 20000),
        ...(plan.origin === "job_wake"
          ? { origin: "job_wake", ...(plan.wake ? { wake: plan.wake } : {}) }
          : {}),
      };
      journalRun = new RunJournal(uid, chatId, plan.runId, jmeta);
      if (!(await journalRun.open({ ...jmeta, chat_id: chatId }))) journalRun = null;
    } catch (e) {
      warnThrottled("[turn] run journal open", e);
      journalRun = null;
    }
  }
  const q = new FileEvenements(1000);
  const contenuPartiel: string[] = [];
  const fichiers = new Map<string, Dict>();
  const compactions: Dict[] = [];
  let compactionEnCours: Dict = {};
  const toursVus = { n: 0, arme: false };
  const raisonnementPartiel: string[] = [];
  let historiquePartiel: unknown[] = [];
  const etapes = new JournalEtapes();
  let erreurTour: Dict | null = null;
  let nouvelEtatCompression: Dict = {};
  let nouvellesClesElaguees: string[] = [];
  const suffixeTour = suffixeDeQuestion(
    plan.secretsSuffix,
    plan.jobSuffix,
    plan.memorySuffix,
    plan.dateSuffix,
  );
  const nouveauSuffixe: { text?: string } = suffixeTour ? { text: suffixeTour } : {};
  const issueJobs = { message: false, reponse: false, suffixe: false };
  const drapeaux = { detache: false, lecteurParti: false, outils: false, finalEnvoye: false };
  let outcome: RunOutcome | null = null;
  let { updatedAt: baselineUpdatedAt, messages: baselineMessages, title: baselineTitle } = base;
  let comprPrevState = base.comprPrevState;

  const onEvent = async (ev: Dict): Promise<void> => {
    const t = estDict(ev) ? ev["type"] : undefined;
    if (t === "tool_history_partial") {
      if (Array.isArray(ev["tool_history"])) historiquePartiel = [...(ev["tool_history"] as unknown[])];
      return;
    }
    if (t === "llm_user_suffix") {
      if (typeof ev["text"] === "string" && ev["text"])
        nouveauSuffixe["text"] = suffixeTour ? `${suffixeTour}\n\n${ev["text"]}` : ev["text"];
      return;
    }
    if (t === "prune_state") {
      if (Array.isArray(ev["keys"]))
        nouvellesClesElaguees = (ev["keys"] as unknown[]).filter((k): k is string => typeof k === "string");
      return;
    }
    if (t === "compression_state") {
      nouvelEtatCompression = {
        round: ev["round"] ?? null,
        covered_turns: ev["covered_turns"] ?? null,
        summary_xml: ev["summary_xml"] ?? null,
        turns_compressed: ev["turns_compressed"] ?? null,
        ledger_block: typeof ev["ledger_block"] === "string" ? ev["ledger_block"] : "",
      };
      return;
    }
    if (t === "iteration") toursVus.arme = true;
    else if (t === "tool_call" && toursVus.arme) {
      toursVus.n += 1;
      toursVus.arme = false;
    } else if (t === "compression_start") {
      compactionEnCours = {
        reason: ev["reason"] ?? null,
        threshold: ev["threshold"] ?? null,
        ctx_size: ev["ctx_size"] ?? null,
        round: toursVus.n,
      };
    } else if (t === "compression_done") {
      const st = estDict(ev["stats"]) ? ev["stats"] : {};
      if (st["compressed"] === true)
        compactions.push(compactionPourMessage({ ...st, ...compactionEnCours, path: ev["path"] ?? null }));
      compactionEnCours = {};
    } else if (t === "error") erreurTour = erreurPropre(ev) ?? erreurTour; // kept on the message, shown again after a reload
    if (t === "tool_result" || t === "task_step") fcMerge(fichiers, ev["files"]);
    if (dropEventAfterCancel(t, isChatCancelled(uid, chatId), ev["status"])) return;
    etapes.noter(ev);
    if (t === "tool_call" || t === "tool_result") drapeaux.outils = true;
    else if (t === "final") drapeaux.finalEnvoye = true;
    const text = typeof ev["text"] === "string" ? ev["text"] : "";
    if (t === "content_token") {
      contenuPartiel.push(text);
      if (contenuPartiel.length > 512)
        contenuPartiel.splice(0, contenuPartiel.length, contenuPartiel.join(""));
    } else if (t === "content_replace") contenuPartiel.splice(0, contenuPartiel.length, text);
    else if (t === "thinking_token") {
      raisonnementPartiel.push(text);
      if (raisonnementPartiel.length > 512)
        raisonnementPartiel.splice(0, raisonnementPartiel.length, raisonnementPartiel.join(""));
    }
    journalRun?.append(ev);
    if (t === "final") {
      const statut =
        ev["cancelled"] === true
          ? "cancelled"
          : ev["persisted"] === false && typeof ev["persist_error"] === "string" && ev["persist_error"] !== ""
            ? "error"
            : "done";
      void journalRun?.close(statut);
      outcome ??= statut;
    }
    if (drapeaux.detache || drapeaux.lecteurParti) return;
    await q.put(ev);
  };

  /** Puts the compression state (new, else carried over) at the head of the stored list; never blocking. */
  const avecEtatCompression = async (full: Dict[]): Promise<Dict[]> => {
    try {
      if (plan.chatReadFailed && comprPrevState === null) {
        try {
          const relu = await getChat(db, uid, chatId);
          if (relu)
            comprPrevState = extractCompressionState(
              Array.isArray(relu.messages) ? relu.messages : [],
            ) as Dict | null;
        } catch (e) {
          log.warn(
            `[chat_stream] compaction state reread failed — persisting WITHOUT carry-forward: ${String(e)}`,
          );
        }
      }
      const etat =
        stateMessage(nouvelEtatCompression) ?? (comprPrevState ? stateMessage(comprPrevState) : null);
      return etat === null ? full : [etat, ...(stripSummaryMessages(full) as Dict[])];
    } catch (e) {
      log.warn(`[chat_stream] compaction state step failed (persisting without state): ${String(e)}`);
      return full;
    }
  };

  /** Question written at the very start of a resumable turn (under the optimistic guard), database realigned. */
  const persisterQuestion = async (): Promise<void> => {
    if (!plan.resumable || plan.chatReadFailed || plan.isContinue) return;
    try {
      const tot = await avecEtatCompression([...plan.msgs]);
      const ts = Date.now() / 1000;
      const ok = await res.persistChat(uid, chatId, plan.title, tot, ts, baselineUpdatedAt);
      if (ok !== false) {
        issueJobs.message = true;
        baselineUpdatedAt = ts;
        baselineMessages = tot;
        baselineTitle = plan.title;
      }
    } catch (e) {
      warnThrottled("[turn] early question write", e);
    }
  };

  const issueDuTour = (statut: RunOutcome, kind = ""): void => {
    outcome = statut;
    bestEffort("[turn] run outcome", () => currentRun()?.finish(statut, kind));
  };

  const controleur = new AbortController();
  const estAnnule = (): boolean => isChatCancelled(uid, chatId);

  const corpsWorker = async (): Promise<void> => {
    // A stop that names this run came while it was being prepared; any other one is over.
    if (isRunCancelled(uid, chatId, plan.runId)) controleur.abort(new CancelledError("chat canceled"));
    else clearChatCancellation(uid, chatId);
    let finalAssistant = "";
    let tourPersiste = false;
    let annule = false;
    let plante = false;
    const taskUsage: Dict = {};
    const imageSink: Dict = {};
    let titre: { fini: boolean; valeur: string | null } | null = null;
    let fluxOuvert = true;
    /** Title by the model asked of the turn's engine at the very start, set and sent as it arrives, even after a stop. */
    const lancerTitre = (): { fini: boolean; valeur: string | null } => {
      const t = { fini: false, valeur: null as string | null };
      void bestEffortUnlessAborted("[turn] title generation", () =>
        useLlmTarget(target, () => reglages.titre(selectedModel, plan.titleContent, { chatId })),
      ).then(async (generated) => {
        const v = generated ?? null;
        t.fini = true;
        t.valeur = v;
        if (!v) return;
        const stored = await bestEffortUnlessAborted("[turn] title storage", () =>
          setTitleIfDefault(db, uid, chatId, v, plan.title),
        );
        if (!stored) return;
        if (fluxOuvert && !drapeaux.finalEnvoye)
          await bestEffortUnlessAborted("[turn] title event", () =>
            onEvent({ type: "title", chat_id: chatId, title: v }),
          );
      });
      return t;
    };
    /** Title arrived while the turn was being written, which may have kept the provisional one: set again, unless renamed meanwhile. */
    const rattraperTitre = async (ecrit: string, id: string): Promise<string> => {
      const t = titre as { fini: boolean; valeur: string | null } | null;
      if (!t?.fini || !t.valeur || ecrit !== plan.title) return ecrit;
      const stored = await bestEffortUnlessAborted("[turn] late title storage", () =>
        setTitleIfDefault(db, uid, id, t.valeur as string, plan.title),
      );
      return stored ? t.valeur : ecrit;
    };
    try {
      await persisterQuestion();
      const withTools =
        plan.imageToolOn ||
        plan.activeMcpServers.some(
          (s) => !Array.isArray(s.filter_categories) || s.filter_categories.length > 0,
        );
      await onEvent({ type: "mode", phase: withTools ? "tools" : "thinking" });

      let metrics: Dict = {};
      let assistant = "";
      let thinkingText = "";
      const qstatus = await reglages.etatFile(selectedModel, target);
      // The title starts after the model state is read: its own request does not count in it.
      if (plan.titleWasGenerated && !plan.chatReadFailed) titre = lancerTitre();
      // A model being loaded: its watch clears the state, and the client clears it at the `final` anyway.
      if (qstatus["kind"] === "loading") {
        await onEvent({ type: "queue_status", ...qstatus });
        useLlmTarget(target, () => reglages.loadWatch(selectedModel ?? "", onEvent, uid, chatId, qstatus));
      }
      await useLlmTarget(target, async () => {
        await onEvent({ type: "mode", phase: "tools" });
        let slotParent: number | null = null;
        const taskBuiltin = plan.agentsOn
          ? buildTaskBuiltinTool({
              username: plan.username,
              chatId,
              model: selectedModel,
              samplingOverride: plan.samplingOverride,
              isCancelled: estAnnule,
              signal: controleur.signal,
              onEvent,
              usageSink: taskUsage,
              customAgents: Array.isArray(plan.userSettings.custom_agents)
                ? plan.userSettings.custom_agents
                : [],
              userMcpConfigs: await agentMcpConfigs(db, plan.userSettings, uid, plan.secretsMcp),
              userId: uid,
              thinkingMode: plan.thinkingMode,
              slotParent: () => slotParent,
            })
          : {};
        const imageBuiltin: Record<string, OutilIntegre> = plan.imageToolOn
          ? buildImageBuiltinTools({
              base: db,
              userId: uid,
              chatId,
              onEvent,
              signal: controleur.signal,
              sink: imageSink,
              messages: plan.msgsForLlm,
            })
          : {};
        const routineBuiltin: Record<string, OutilIntegre> = plan.routineToolOn
          ? buildRoutineBuiltinTool({ base: db, userId: uid })
          : {};
        const agentBuiltin: Record<string, OutilIntegre> = plan.agentToolOn
          ? buildAgentBuiltinTool({
              base: db,
              userId: uid,
              serveurs: () => agentMcpConfigs(db, plan.userSettings, uid, plan.secretsMcp),
              reveil: plan.origin === "job_wake",
            })
          : {};
        const questionBuiltin: Record<string, OutilIntegre> = plan.questionToolOn
          ? buildQuestionBuiltinTool()
          : {};
        const tous = {
          ...taskBuiltin,
          ...imageBuiltin,
          ...routineBuiltin,
          ...agentBuiltin,
          ...questionBuiltin,
        };
        [assistant, , metrics] = await reglages.boucle({
          messages: plan.msgsForLlm,
          mcpConfigs: plan.activeMcpServers,
          onEvent,
          username: plan.username,
          userId: uid,
          model: selectedModel,
          builtinTools: Object.keys(tous).length ? tous : null,
          isCancelled: estAnnule,
          signal: controleur.signal,
          chatId,
          samplingOverride: plan.samplingOverride,
          thinkingMode: plan.thinkingMode,
          memoryEnabled: plan.memoryOn,
          compressionPrevState: comprPrevState,
          liveShell: plan.liveShellOn,
          webCaptures: plan.webCapturesOn,
          compressionEnabled: plan.compressionOn,
          compactionThreshold: plan.compactionThreshold,
          compactionMaxRounds: plan.compactionMaxRounds,
          pruneKeys: plan.prunedKeys,
          askApprovals: plan.origin !== "job_wake",
          denyToolNames: plan.denyTools,
          readOnly: plan.planMode,
          userSuffixRoom: SUFFIXE_LLM_MAX - (suffixeTour ? suffixeTour.length + 2 : 0),
          slotPrefere: () => slotParent,
          surSlot: (pris) => {
            slotParent = pris;
          },
        });
        thinkingText = estDict(metrics) && typeof metrics["thinking"] === "string" ? metrics["thinking"] : "";
        const tasks = taskUsage["tasks"];
        if (typeof tasks === "number" && tasks !== 0) logMetric("task_runs", tasks, { user: plan.username });
      });
      let ctxSnap: ContextUsageSnapshot | null = null;
      try {
        ctxSnap = await ctxUsageSnapshot(metrics, selectedModel, target);
      } catch (e) {
        warnThrottled("[turn] context usage snapshot", e);
      }
      const [msg, avant, apres, contenu] = messageAssistant(assistant, thinkingText, metrics, {
        execId: plan.execId,
        ctxSnap,
        taskUsage,
        filesChanged: fichiers,
        compactions,
        pruneKeys: nouvellesClesElaguees,
        msgs: plan.msgs,
        isContinue: plan.isContinue,
        toolImages: Array.isArray(imageSink["images"]) ? (imageSink["images"] as unknown[]) : null,
        toolMeta: etapes.versMessage(),
      });
      if (erreurTour) msg["error"] = erreurTour;
      assistant = contenu;
      let full = await avecEtatCompression([...avant, msg, ...apres]);
      full = (await embedChartConfigs(db, uid, chatId, full)) as Dict[];
      let persisted = false;
      let persistError: string | null = null;
      let finalTitle = plan.title;
      const t = titre as { fini: boolean; valeur: string | null } | null;
      if (t?.fini && t.valeur) finalTitle = t.valeur;
      let chatEffectif = chatId;
      try {
        tourPersiste = true;
        let ret: boolean;
        [ret, finalTitle] = await persistTurn(res.persistChat, uid, chatId, finalTitle, full, {
          baselineUpdatedAt,
          baselineMessages,
          baselineTitle,
          readChat: (u, c) => getChat(db, u, c),
        });
        if (ret === false) {
          persistError = "conflict";
          log.warn(
            `[chat_stream] persist hit an optimistic conflict (concurrent turn on the same chat) user_id=${uid} ` +
              `chat_id=${court(chatId)} — not overwritten`,
          );
        } else {
          await archiveChatsBeyondCap(db, uid);
          persisted = true;
          issueJobs.message = issueJobs.reponse = true;
        }
      } catch (e) {
        if (isChatSaveRefusal(e)) {
          const nouveau = tokenHex(12);
          log.warn(
            `[chat_stream] cross-user chat_id collision — switching to a new server id user_id=${uid} old=${court(chatId)} ` +
              `new=${nouveau.slice(0, 12)}: ${e.message}`,
          );
          try {
            await res.persistChat(uid, nouveau, finalTitle, full, Date.now() / 1000, null);
            await archiveChatsBeyondCap(db, uid);
            chatEffectif = nouveau;
            persisted = true;
          } catch (e2) {
            persistError = "collision";
            log.warn(
              `[chat_stream] retry on a new id failed user_id=${uid} chat_id=${nouveau.slice(0, 12)}: ${String(e2)}`,
            );
          }
        } else {
          persistError = "db";
          log.warn(
            `[chat_stream] turn persistence failed (reply generated but NOT saved) user_id=${uid} chat_id=${court(chatId)}: ` +
              `${String(e)}`,
          );
        }
      }
      if (persisted) finalTitle = await rattraperTitre(finalTitle, chatEffectif);
      const doPrune = persisted && nouvellesClesElaguees.length > 0;
      const doTools = persisted && plan.mcpOn && plan.origin !== "job_wake";
      const planOff = planModeShouldEnd(plan.planMode, persisted, metrics);
      const doCtx = persisted && ctxSnap !== null;
      let suffixes: Dict | null = null;
      let rangSuffixe: number | null = null;
      if (persisted && !plan.isContinue) {
        try {
          [suffixes, rangSuffixe] = suffixeQuestion(plan.messages, plan.existingChat, nouveauSuffixe);
        } catch (e) {
          warnThrottled("[turn] user suffix signature", e);
        }
      }
      const doMemory =
        persisted && plan.memorySnapshot !== undefined && !(plan.memorySuffix && suffixes === null);
      const headDate = persisted && plan.headDate !== plan.existingChat?.head_date ? plan.headDate : null;
      let planDone = false;
      if (persisted && plan.isContinue)
        for (const run of plan.runsAnnonces ?? []) marquerAnnonce(uid, chatId, run);
      if (doPrune || doTools || planOff || doCtx || suffixes || doMemory || headDate) {
        try {
          const ok = await finalizeTurnMeta(db, uid, chatEffectif, {
            prunedKeys: doPrune ? [...nouvellesClesElaguees] : null,
            tools: doTools
              ? [...plan.uiToolCats, ...plan.uiExtIds, ...plan.uiExcl.map((n) => "-" + n)]
              : null,
            toolsBefore: plan.existingChat?.tools ?? null,
            planModeOff: planOff,
            ctxUsage: doCtx ? ctxSnap : null,
            userSuffixes: suffixes,
            suffixDropFromRank: rangSuffixe,
            ...(doMemory ? { memorySnapshot: plan.memorySnapshot } : {}),
            headDate,
          });
          planDone = ok && planOff;
          if (suffixes) {
            issueJobs.suffixe = ok;
            if (ok) for (const run of plan.runsAnnonces ?? []) marquerAnnonce(uid, chatId, run);
          }
        } catch (e) {
          warnThrottled("[turn] turn metadata write", e);
        }
      }
      finalAssistant = assistant;
      if (ctxSnap) {
        try {
          await onEvent({
            type: "kv_cache",
            used: ctxSnap["used"],
            total: ctxSnap["total"],
            pct: ctxSnap["pct"],
          });
        } catch (e) {
          warnThrottled("[turn] kv_cache event", e);
        }
      }
      await onEvent(
        payloadFinal(assistant, msg, thinkingText, metrics, {
          execId: plan.execId,
          chatId: chatEffectif,
          planDone,
          titleWasGenerated: plan.titleWasGenerated,
          finalTitle,
          persisted,
          persistError,
        }),
      );
      await res.indexTurn?.(plan.lastUserText, assistant);
      logMetric("message_sent", 1, { role: "user", user: plan.username }, uid);
      logMetric("message_sent", 1, { role: "assistant", user: plan.username }, uid);
    } catch (e) {
      if (estErreurAnnulation(e) || controleur.signal.aborted) {
        annule = true;
        issueDuTour("cancelled");
        log.info("[chat_stream] Cancellation detected, saving the partial…");
      } else {
        log.error(`[chat_stream] generation failed: ${String(e).slice(0, 300)}`);
        plante = true;
        let texte: string;
        let detail: string;
        let kind: string;
        if (e instanceof LLMFailure) [texte, detail, kind] = [e.message, e.detail, e.kind];
        else {
          kind = llmErrorKind(e);
          texte = t("server:turn.error.internal");
          detail = t("server:turn.error.in_log");
        }
        issueDuTour("error", kind);
        erreurTour = erreurPourMessage(texte, detail, kind);
        await onEvent({ type: "error", text: texte, detail, kind });
      }
    } finally {
      fluxOuvert = false;
      let titrePartiel = plan.title;
      const t = titre as { fini: boolean; valeur: string | null } | null;
      if (t?.fini && t.valeur) titrePartiel = t.valeur;
      if ((annule || plante) && !finalAssistant && !tourPersiste) {
        try {
          etapes.arreter();
          const p = messagePartiel(contenuPartiel, raisonnementPartiel, historiquePartiel, {
            execId: plan.execId,
            taskUsage,
            filesChanged: fichiers,
            compactions,
            msgs: plan.msgs,
            isContinue: plan.isContinue,
            toolImages: Array.isArray(imageSink["images"]) ? (imageSink["images"] as unknown[]) : null,
            toolMeta: etapes.versMessage(),
            erreur: plante ? erreurTour : null,
          });
          let persiste = false;
          let erreur: string | null = null;
          try {
            let r: boolean;
            [r, titrePartiel] = await persistTurn(
              res.persistChat,
              uid,
              chatId,
              titrePartiel,
              await avecEtatCompression(p.conversation),
              { baselineUpdatedAt, baselineMessages, baselineTitle, readChat: (u, c) => getChat(db, u, c) },
            );
            if (r === false) erreur = "conflict";
            else persiste = issueJobs.message = issueJobs.reponse = true;
            if (persiste) titrePartiel = await rattraperTitre(titrePartiel, chatId);
            const headDate = plan.headDate !== plan.existingChat?.head_date ? plan.headDate : null;
            if (persiste && (nouvellesClesElaguees.length || headDate))
              await bestEffortUnlessAborted("[turn] partial pruned keys", () =>
                finalizeTurnMeta(db, uid, chatId, { prunedKeys: [...nouvellesClesElaguees], headDate }),
              );
          } catch (e) {
            erreur = "db";
            log.warn(
              `[chat_stream] partial persistence failed (interrupted reply NOT saved) user_id=${uid} chat_id=${court(chatId)}: ` +
                `${String(e)}`,
            );
          }
          const final: Dict = {
            type: "final",
            assistant: p.message["content"],
            run_ids: nonEmptyList(p.message["run_ids"]) ? p.message["run_ids"] : [plan.execId],
            ...(nonEmptyList(p.message["tool_images"]) ? { tool_images: p.message["tool_images"] } : {}),
            ...(estDict(p.message["tool_meta"]) ? { tool_meta: p.message["tool_meta"] } : {}),
            chat_id: chatId,
            metrics: null,
            thinking: "thinking" in p.message ? p.message["thinking"] : p.raisonnement,
            tool_limit_reached: false,
            cancelled: annule,
            truncated: plante,
            persisted: persiste,
            truncated_in_think: !p.texte && Boolean(p.raisonnementFusionne),
          };
          if (erreur) final["persist_error"] = erreur;
          if (plan.titleWasGenerated) final["title"] = titrePartiel;
          await onEvent(final);
        } catch (e) {
          log.warn(`[chat_stream] Saving the partial failed: ${String(e)}`);
          if (!drapeaux.finalEnvoye) {
            const texte = contenuPartiel.join("").trim();
            const pensee = raisonnementPartiel.join("").trim();
            await bestEffortUnlessAborted("[turn] fallback final event", () =>
              onEvent({
                type: "final",
                assistant: texte || CANCEL_PLACEHOLDER,
                run_ids: [plan.execId],
                chat_id: chatId,
                metrics: null,
                thinking: pensee,
                tool_limit_reached: false,
                cancelled: annule,
                truncated: true,
                persisted: false,
                persist_error: "db",
                truncated_in_think: !texte && Boolean(pensee),
              }),
            );
          }
        }
      }
    }
  };

  /** Runs the turn body; a failure escaping it ends the stream with one `error` event, and the terminator is queued exactly once. */
  const worker = async (): Promise<void> => {
    try {
      await corpsWorker();
    } catch (e) {
      log.error(`[chat_stream] worker failed: ${descriptionPanne(e)}`);
      if (!(drapeaux.finalEnvoye || drapeaux.detache || drapeaux.lecteurParti))
        await bestEffortUnlessAborted("[turn] worker failure event", () =>
          onEvent({ type: "error", text: t("server:turn.error.stream") }),
        );
    } finally {
      if (!(drapeaux.detache || drapeaux.lecteurParti)) await q.put(null);
    }
  };

  const etat = { fini: false };
  registerChatTask(uid, controleur, chatId, {
    presenceToken: claimed?.jeton ?? null,
    instantane: plan.instantane ?? null,
  });
  // A message sent in an archived chat brings it back among the active ones, before the pages hear of the run.
  if (plan.existingChat?.archived && (plan.origin ?? "user") === "user")
    await bestEffort("[turn] chat back from the archives", () => unarchiveChat(db, uid, chatId));
  announceRun(plan, "started");
  const tache = runScope(
    "chat",
    {
      runId: plan.execId,
      userId: uid,
      chatId,
      model: selectedModel || "",
      engine: engineForTarget(target).key,
    },
    () =>
      usageScope("chat", { userId: uid, originId: chatId }, () =>
        inLanguage(accountLanguage(plan.userSettings), worker),
      ),
  )
    .catch((e: unknown) => log.error(`[chat_stream] worker scope failed: ${descriptionPanne(e)}`))
    .finally(async () => {
      const journalAFermer = journalRun as RunJournal | null;
      if (journalAFermer !== null) {
        await bestEffortUnlessAborted("[turn] run journal close", () =>
          journalAFermer.close(drapeaux.finalEnvoye ? "done" : "error"),
        );
      }
      etat.fini = true;
      jobsTour()?.finTour(uid, chatId, plan.runId, issueJobs);
      announceRun(plan, outcome ?? "error");
    });
  try {
    for await (const ev of drainCoalesced(q, { signal, dormir: (s) => reglages.dormir(s) })) yield ev;
  } catch (e) {
    log.error(`[chat_stream] error in the stream drain: ${String(e)}`);
    yield { type: "error", text: t("server:turn.error.stream") };
  } finally {
    stopLoadWatch(uid, chatId);
    const stoppe = isChatCancelled(uid, chatId);
    const detacher = shouldDetachRun({
      detachEnabled: Boolean(config.DETACH_RUN_ON_DISCONNECT) || plan.resumable,
      taskDone: etat.fini,
      userStopped: stoppe,
      toolsRan: drapeaux.outils,
    });
    if (detacher) {
      drapeaux.detache = true;
      q.couper();
      void tache.finally(() => unregisterChatTask(uid, chatId, controleur));
      log.info(
        `[chat_stream] client disconnected — run DETACHED (user=${uid} chat=${chatId}): it will run to ` +
          "the end and persist on its own.",
      );
    } else {
      drapeaux.lecteurParti = true;
      q.couper();
      await cloturerRun(tache, etat, controleur, uid, chatId, drapeaux.finalEnvoye);
    }
  }
}
