// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/jobs/jobs.ts — chat background job state: lists, wake queue and planned wake-ups (followed live), SSE `chat_job` / `chat_wake`, stop, switch, typing ping. */
import type { ReponseJobs, ResumeJob, ResumeReveil } from "@elpis/contracts";
import { ref, watch } from "vue";
import type { Ref } from "vue";

import type { ChatJobData, ChatWakeData } from "../../auth/system-sse";
import { serverNowSeconds } from "../../../platform/clock";
import type { HttpClient } from "../../../platform/http/client";
import { failureMessage, valueOrNull } from "../../../platform/http/result";
import { t } from "../../../platform/i18n";

import { stopJobs, loadJobs, setWakeEnabled, reportTyping } from "./client";
import type { StopBody } from "./client";
import { isJobActive } from "./format";

interface JobsRefs {
  readonly currentChatId: Ref<unknown>;
  readonly inputMessage: Ref<string>;
  readonly isStreaming: Ref<boolean>;
  /** Questionnaire open or with answers: counts as typing in progress. */
  readonly activeQuestionnaire?: Ref<boolean>;
}

export interface JobsContext {
  http: HttpClient;
  showToast(message: string, type?: string): void;
  openConfirm(title: string, text?: string, danger?: boolean, label?: string): Promise<boolean>;
  openInEditor?: (path: string) => unknown;
  loadChat(id: string, opts?: { force?: boolean; noAttach?: boolean }): Promise<unknown>;
  reattachOrFollow(id: string, wake?: ResumeReveil): Promise<void>;
}

const PING_MS = 10_000;

const serverId = (id: unknown): string | null => {
  const s = typeof id === "string" ? id : "";
  return s && !s.startsWith("__") ? s : null;
};

/** Replaces or adds a job (most recent first), in a fresh list. */
function merge(list: readonly ResumeJob[], job: ResumeJob): ResumeJob[] {
  const rest = list.filter((j) => j.id !== job.id);
  return [job, ...rest].sort((a, b) => b.created_at - a.created_at);
}

export function createJobs(refs: JobsRefs, ctx: JobsContext) {
  const { currentChatId, inputMessage, isStreaming, activeQuestionnaire } = refs;
  const jobsChat = ref<ResumeJob[]>([]);
  /** Tasks of the whole account, `null` before the first read. */
  const jobsAll = ref<ResumeJob[] | null>(null);
  const open = ref(false);
  const wakeQueue = ref<ReponseJobs["wake_queue"]>([]);
  const wakeRunning = ref<ReponseJobs["wake_running"]>([]);
  // Tasks of the displayed chat whose wake-up is on the way: end seen live with events to put back, wake queued or running.
  const plannedWakes = ref<string[]>([]);
  const wakeDisabled = ref(false);
  const limits = ref({ chat: 3, account: 5 });
  let rereadFor: string | null = null;
  let generation = 0;

  const activeChat = (): string | null => serverId(currentChatId.value);

  function applyReply(reply: ReponseJobs, all: boolean): void {
    if (all) jobsAll.value = reply.jobs;
    else {
      jobsChat.value = reply.jobs;
      if (reply.wake_disabled !== undefined) wakeDisabled.value = reply.wake_disabled;
    }
    wakeQueue.value = reply.wake_queue;
    wakeRunning.value = reply.wake_running;
    limits.value = { chat: reply.max_per_chat, account: reply.max_per_user };
  }

  /** Rereads the chat's list. */
  async function reload(): Promise<void> {
    const mine = ++generation;
    const id = activeChat();
    if (!id) {
      jobsChat.value = [];
      wakeDisabled.value = false;
    } else {
      const reply = valueOrNull(await loadJobs(ctx.http, id));
      if (mine === generation && reply && id === activeChat()) applyReply(reply, false);
    }
  }

  async function loadAll(): Promise<void> {
    const r = await loadJobs(ctx.http, null);
    if (r.type === "ok") return applyReply(r.value, true);
    jobsAll.value ??= [];
    const message = failureMessage(r, t("chat:jobs.list_failed"));
    if (message !== null) ctx.showToast(message, "error");
  }

  function plan(ids: readonly string[], on: boolean): void {
    const rest = plannedWakes.value.filter((id) => !ids.includes(id));
    if (on) plannedWakes.value = [...rest, ...ids];
    else if (rest.length !== plannedWakes.value.length) plannedWakes.value = rest;
  }

  function onChatJob(d: ChatJobData): void {
    if (jobsAll.value) jobsAll.value = merge(jobsAll.value, d.job);
    if (d.chat_id === activeChat()) {
      jobsChat.value = merge(jobsChat.value, d.job);
      // Waking end (a stop by the user never wakes): the core decides the wake-up after its quiet window.
      const j = d.job;
      if (j.pending_events === 0) plan([j.id], false);
      else if (!isJobActive(j) && j.wake && j.state !== "killed") plan([j.id], true);
    }
  }

  /** Account wake queue and running wake-ups kept up to date by `chat_wake`, without rereading the list. */
  function trackQueue(d: ChatWakeData): void {
    const others = <T extends { chat_id: string }>(l: readonly T[]): T[] =>
      l.filter((x) => x.chat_id !== d.chat_id);
    const now = serverNowSeconds();
    const base = { chat_id: d.chat_id, chat_title: d.chat_title };
    wakeQueue.value =
      d.status === "queued"
        ? [...others(wakeQueue.value), { ...base, since: now, events: d.wake.events.length }]
        : others(wakeQueue.value);
    wakeRunning.value =
      d.status === "started" && d.run_id
        ? [...others(wakeRunning.value), { ...base, run_id: d.run_id, started_at: now }]
        : others(wakeRunning.value);
  }

  function onChatWake(d: ChatWakeData): void {
    const isCurrent = d.chat_id === activeChat();
    trackQueue(d);
    if (isCurrent)
      plan(
        d.wake.events.map((e) => e.job_id),
        d.status === "queued" || d.status === "started",
      );
    if (d.status === "started" && isCurrent) {
      void ctx.reattachOrFollow(d.chat_id, d.wake);
    } else if (d.status === "done" && isCurrent) {
      if (isStreaming.value) rereadFor = d.chat_id;
      else void ctx.loadChat(d.chat_id, { force: true, noAttach: true });
    }
    if (open.value) void reload();
  }

  watch(isStreaming, (value) => {
    if (value || !rereadFor) return;
    const id = rereadFor;
    rereadFor = null;
    if (id === activeChat()) void ctx.loadChat(id, { force: true, noAttach: true });
  });

  watch(currentChatId, () => {
    jobsChat.value = [];
    plannedWakes.value = [];
    wakeDisabled.value = false;
    void reload();
  });

  function toggle(v?: boolean): void {
    open.value = v ?? !open.value;
    if (open.value) void reload();
  }

  /** Asks for the stop, rereads the list and says the result. */
  async function stop(body: StopBody): Promise<void> {
    const r = await stopJobs(ctx.http, body);
    if (r.type !== "ok") {
      const message = failureMessage(r, t("chat:jobs.stop_failed"), {
        unconfirmed: t("chat:jobs.stop_unconfirmed"),
      });
      if (message !== null) ctx.showToast(message, "error");
      return;
    }
    void reload();
    const reply = r.value;
    if (reply.not_found.length)
      ctx.showToast(t("chat:jobs.not_found", { ids: reply.not_found.join(", ") }), "error");
    else ctx.showToast(t("chat:jobs.stopped", { count: reply.stopped.length }), "success");
  }

  async function stopChat(id = activeChat()): Promise<void> {
    if (id) await stop({ chat_id: id });
  }

  /** After a single confirmation: the chat's background tasks, and the turn's agents that the dock stops with them. */
  async function stopAll(agents = 0, stopAgents?: () => void): Promise<void> {
    const id = activeChat();
    const n = id ? jobsChat.value.filter(isJobActive).length : 0;
    if (!n && !agents) return;
    const text = agents
      ? n
        ? t("chat:jobs.to_stop_both", {
            agents: t("chat:page.dock.agents_count", { count: agents }),
            tasks: t("chat:jobs.tasks_count", { count: n }),
          })
        : t("chat:jobs.to_stop_agents", { agents: t("chat:page.dock.agents_count", { count: agents }) })
      : t("chat:history.jobs_warning", { count: n });
    if (!(await ctx.openConfirm(t("chat:jobs.stop_all_title"), text, true, t("chat:page.dock.stop")))) return;
    stopAgents?.();
    if (n) await stopChat(id);
  }

  async function toggleWake(): Promise<void> {
    const id = activeChat();
    if (!id) return;
    const wanted = !wakeDisabled.value;
    const r = await setWakeEnabled(ctx.http, id, wanted);
    if (r.type === "ok") wakeDisabled.value = r.value;
    else {
      const message = failureMessage(r, t("chat:jobs.wake_failed"));
      if (message !== null) ctx.showToast(message, "error");
    }
  }

  function openLog(job: ResumeJob): void {
    const path = job.log.startsWith("/") ? job.log : "/work/" + job.log.replace(/^\.?\//, "");
    ctx.openInEditor?.(path);
  }

  /** Active jobs of a chat (delete confirmation); the account list serves the bulk deletes. */
  async function countActive(chatIds: readonly string[]): Promise<number> {
    const ids = new Set(chatIds);
    const reply = valueOrNull(await loadJobs(ctx.http, null));
    return reply ? reply.jobs.filter((j) => isJobActive(j) && ids.has(j.chat_id)).length : 0;
  }

  // Typing in progress: the core defers the wake-ups while the draft is not empty.
  let typingTimer: ReturnType<typeof setInterval> | null = null;
  function pingTyping(): void {
    const id = activeChat();
    if (id) void reportTyping(ctx.http, id);
  }
  function stopPing(): void {
    if (typingTimer) clearInterval(typingTimer);
    typingTimer = null;
  }
  const isTyping = (): boolean => !!inputMessage.value.trim() || !!activeQuestionnaire?.value;
  watch([inputMessage, currentChatId, () => !!activeQuestionnaire?.value], () => {
    if (!isTyping()) {
      stopPing();
      return;
    }
    if (typingTimer) return;
    pingTyping();
    typingTimer = setInterval(() => {
      if (!isTyping()) stopPing();
      else pingTyping();
    }, PING_MS);
  });

  function reset(): void {
    stopPing();
    jobsChat.value = [];
    jobsAll.value = null;
    wakeQueue.value = [];
    wakeRunning.value = [];
    plannedWakes.value = [];
    open.value = false;
  }

  return {
    jobsChat,
    jobsAll,
    jobsOpen: open,
    jobsWakeQueue: wakeQueue,
    jobsWakeInProgress: wakeRunning,
    jobsWakesPlanned: plannedWakes,
    jobsWakeDisabled: wakeDisabled,
    jobsLimits: limits,
    jobsReload: reload,
    jobsOnChatJob: onChatJob,
    jobsOnChatWake: onChatWake,
    jobsToggle: toggle,
    jobsStop: (id: string) => stop({ ids: [id] }),
    jobsStopAll: stopAll,
    jobsStopChat: () => stopChat(),
    jobsRefresh: () => Promise.all([reload(), loadAll()]),
    jobsToggleWake: toggleWake,
    jobsOpenLog: openLog,
    jobsCountActive: countActive,
    jobsReset: reset,
  };
}
