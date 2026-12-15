// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/message/background-tasks.ts — background tasks in the thread: the `shell_job` call that starts a job and the job itself, clock at server time, bubble waiting for its wake-up (footer hidden). */
import type { ReponseJobs, ResumeJob, ResumeReveil } from "@elpis/contracts";

import { t } from "../../../platform/i18n";
import { formatDuration, isJobActive } from "../jobs/format.ts";
import type { ToolStep } from "../tools/types.ts";

interface MessageJobs {
  role?: string;
  origin?: string | null;
  isStreaming?: boolean;
  isError?: boolean;
  isTruncated?: boolean;
  wake?: ResumeReveil | null;
  toolSteps?: readonly ToolStep[] | null;
}

interface JobsEntry {
  idx: number;
  msg: MessageJobs;
}

/** Wake-ups of the displayed conversation, read from the chat page. */
interface PageWakeUps {
  readonly currentChatId: string | null;
  readonly jobsChat: readonly ResumeJob[];
  readonly jobsWakeDisabled: boolean;
  readonly jobsWakeQueue: ReponseJobs["wake_queue"];
  readonly jobsWakeInProgress: ReponseJobs["wake_running"];
  readonly jobsWakesPlanned: readonly string[];
}

export const isJobLaunch = (s: ToolStep): boolean => s.name === "shell_job" && s.args?.["action"] === "start";

function resultText(s: ToolStep): string {
  if (typeof s.result === "string") return s.result;
  return s.result == null ? "" : JSON.stringify(s.result);
}

/** Job started by the step: its id appears in the call result. */
export function jobOfStep(s: ToolStep, jobs: readonly ResumeJob[]): ResumeJob | null {
  if (!isJobLaunch(s) || !jobs.length) return null;
  const result = resultText(s);
  return result ? (jobs.find((j) => result.includes(j.id)) ?? null) : null;
}

/** Call that started the job, from the last message to the first. */
export function launchCall(messages: readonly unknown[], jobId: string): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i] as MessageJobs | null | undefined;
    for (const s of m?.toolSteps ?? [])
      if (s.callId && isJobLaunch(s) && resultText(s).includes(jobId)) return s.callId;
  }
  return null;
}

const pad = (n: number): string => String(n).padStart(2, "0");

/** Clock of a running task: "0 min 38 s", "12 min 05 s", then "1 h 02 min". */
export function jobClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return s < 3600
    ? t("chat:core.duration.minutes_seconds", { minutes: Math.floor(s / 60), seconds: pad(s % 60) })
    : formatDuration(s);
}

// Wake-up of a task finished on the way: planned (end seen live, wake-up queued or running), or conversation queued with events to deliver.
function wakeOnWay(j: ResumeJob, p: PageWakeUps): boolean {
  if (p.jobsWakesPlanned.includes(j.id)) return true;
  const chat = p.currentChatId;
  const queued = !!chat && [...p.jobsWakeQueue, ...p.jobsWakeInProgress].some((r) => r.chat_id === chat);
  return queued && j.pending_events > 0;
}

/** Jobs the reply waits for: started by it, wake-up allowed, active or waking on the way, with no wake-up arrived for them and no user message since. */
export function awaitedJobs(entry: JobsEntry, p: PageWakeUps, messages: readonly unknown[]): ResumeJob[] {
  const m = entry.msg;
  if (p.jobsWakeDisabled || m.role !== "assistant" || m.isStreaming || !p.jobsChat.length) return [];
  const launched = (m.toolSteps ?? []).flatMap((s) => {
    const j = jobOfStep(s, p.jobsChat);
    return j && j.wake && (isJobActive(j) || wakeOnWay(j, p)) ? [j] : [];
  });
  if (!launched.length) return [];
  const wokenUp = new Set<string>();
  for (let i = entry.idx + 1; i < messages.length; i++) {
    const next = messages[i] as MessageJobs | null | undefined;
    if (next?.role === "user" && next.origin !== "job_wake") return [];
    if (next?.origin === "job_wake") for (const ev of next.wake?.events ?? []) wokenUp.add(ev.job_id);
  }
  return launched.filter((j) => !wokenUp.has(j.id));
}

const NONE: readonly ResumeJob[] = Object.freeze([]);

/** What the end of a bubble still waits for (its footer stays hidden): jobs of its replies; nothing if the last reply is streaming, failed or was interrupted. */
export function bubbleWait(
  members: readonly JobsEntry[],
  p: PageWakeUps,
  messages: readonly unknown[],
): readonly ResumeJob[] {
  const last = members[members.length - 1]?.msg;
  if (!last || last.role !== "assistant" || last.isStreaming || last.isError || last.isTruncated) return NONE;
  const seen = new Map<string, ResumeJob>();
  for (const e of members) for (const j of awaitedJobs(e, p, messages)) seen.set(j.id, j);
  return seen.size ? [...seen.values()] : NONE;
}
