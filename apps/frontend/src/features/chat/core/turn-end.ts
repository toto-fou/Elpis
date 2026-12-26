// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/core/turn-end.ts — closing a stopped or failed turn: running steps stopped (duration frozen), sub-agents cancelled (except background ones), turn budget removed. */
import { t } from "../../../platform/i18n";
import type { TranscriptEntry, ChatStep, TaskRun, ChatMessageData, SubAgentTool } from "./types.ts";

const STEP_STOPPED = "stopped";

function stopStep(s: ChatStep, now: number): ChatStep {
  if (s._kind === "compression")
    return { ...s, status: "skipped", progress: 0, reasonLabel: t("chat:core.compaction_skip.interrupted") };
  const ms = typeof s.startedAt === "number" ? Math.max(0, now - s.startedAt) : s.durationMs;
  const { progressInfo: _p, ...rest } = s;
  return { ...rest, status: STEP_STOPPED, ...(typeof ms === "number" ? { durationMs: ms } : {}) };
}

function cancelInputs<T extends SubAgentTool | TranscriptEntry>(list: T[] | undefined): T[] | undefined {
  return list?.some((x) => x.status === "running")
    ? list.map((x) => (x.status === "running" ? { ...x, status: "cancelled" } : x))
    : list;
}

function cancelSubAgent(x: TaskRun): TaskRun {
  return {
    ...x,
    state: "cancelled",
    progress: null,
    tools: cancelInputs(x.tools),
    transcript: cancelInputs(x.transcript),
  };
}

/** Fields to set on the message to close what is still running; `null` if there is nothing to close. */
export function endTurn(m: ChatMessageData, now = Date.now()): Partial<ChatMessageData> | null {
  const p: Partial<ChatMessageData> = {};
  const steps = m.toolSteps;
  if (steps?.some((s) => s.status === "running"))
    p.toolSteps = steps.map((s) => (s.status === "running" ? stopStep(s, now) : s));
  // A background sub-agent survives the turn: only its ✕ stops it.
  const runs = m.taskRuns;
  const cut = (x: TaskRun): boolean => x.state === "running" && !x.background;
  if (runs?.some(cut)) p.taskRuns = runs.map((x) => (cut(x) ? cancelSubAgent(x) : x));
  if (m.iterBudget) p.iterBudget = null;
  return Object.keys(p).length ? p : null;
}
