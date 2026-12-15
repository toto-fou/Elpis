// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/tools/task-summary.ts — sub-agent harness block (`harness` of the final `task` step and of the persisted run): checked read and the card's labels. */
import { schemaBilanTache } from "@elpis/contracts";
import type { BilanTache, StatutTache, VerdictTache } from "@elpis/contracts";
import { z } from "zod";

import { t } from "../../../platform/i18n";
import type { TextKey } from "../../../platform/i18n";
import { fmtElapsed } from "../../../utils/pure-utils";

export type { BilanTache };

// A key added later by the core, or removed since (`git.pr_url` on old runs), does not make the block disappear.
const schemaRead = z.object({ ...schemaBilanTache.shape, git: z.object(schemaBilanTache.shape.git.shape) });

/** Validated block, or `null` (absent on old runs, or unreadable). */
export function readTaskSummary(raw: unknown): BilanTache | null {
  if (raw === undefined || raw === null) return null;
  const read = schemaRead.safeParse(raw);
  return read.success ? read.data : null;
}

const STATUS_LABELS = {
  done: "chat:tools.task.status.done",
  partial: "chat:tools.task.status.partial",
  blocked: "chat:tools.task.status.blocked",
  unknown: "chat:tools.task.status.unknown",
  budget_exhausted: "chat:tools.task.status.budget_exhausted",
  timeout: "chat:tools.task.status.timeout",
  unavailable: "chat:tools.task.status.unavailable",
  error: "chat:tools.task.status.error",
  cancelled: "chat:tools.task.status.cancelled",
} as const satisfies Record<StatutTache, TextKey>;

export const taskStatusLabel = (s: StatutTache): string => t(STATUS_LABELS[s]);

/** Tone class of the badge: green if finished, orange if incomplete, red if failed, neutral if cancelled. */
export function taskStatusClass(s: StatutTache): "is-ok" | "is-warn" | "is-error" | "is-neutral" {
  if (s === "done") return "is-ok";
  if (s === "error" || s === "unavailable") return "is-error";
  if (s === "cancelled") return "is-neutral";
  return "is-warn";
}

const RUN_STATE_LABELS: Readonly<Record<string, TextKey>> = {
  running: "chat:tools.task.run_state.running",
  completed: "chat:tools.task.run_state.completed",
  incomplete: "chat:tools.task.run_state.incomplete",
  timeout: "chat:tools.task.status.timeout",
  failed: "chat:tools.task.run_state.failed",
  cancelled: "chat:tools.task.status.cancelled",
  lost: "chat:tools.task.run_state.lost",
};

/** State of a sub-agent run; an unknown state stays as is. */
export const runStateLabel = (s: string | undefined): string => {
  if (!s) return "";
  return Object.hasOwn(RUN_STATE_LABELS, s) ? t(RUN_STATE_LABELS[s]!) : s;
};

const VERDICT_LABELS = {
  pass: "chat:tools.task.verdict.pass",
  fail: "chat:tools.task.verdict.fail",
  inconclusive: "chat:tools.task.verdict.inconclusive",
} as const satisfies Record<VerdictTache, TextKey>;

export const taskVerdictLabel = (v: VerdictTache): string => t(VERDICT_LABELS[v]);

/** Tone of the verdict badge: green if the check passed, red if it failed, orange if it established nothing. */
export function taskVerdictClass(v: VerdictTache): "is-ok" | "is-warn" | "is-error" {
  return v === "pass" ? "is-ok" : v === "fail" ? "is-error" : "is-warn";
}

/** Reserve of a finished run: status not reached (partial, blocked, unknown) or a `verify` verdict that is not a success. */
type ReserveRun = "partial" | "blocked" | "unknown" | "verdict_fail" | "verdict_inconclusive";

/** Reserve of a finished run without a declared success (status, verdict of a finished `verify`); `null` otherwise. */
export function reserveStatus(run: { state?: string; harness?: BilanTache | null }): ReserveRun | null {
  if (run.state !== "completed") return null;
  const s = run.harness?.status;
  if (s === "partial" || s === "blocked" || s === "unknown") return s;
  const v = run.harness?.verdict;
  if (v === "fail" || v === "inconclusive") return v === "fail" ? "verdict_fail" : "verdict_inconclusive";
  return null;
}

/** Short label of a reserve (harness status, or verdict). */
export function reserveLabel(r: ReserveRun): string {
  return t(
    r === "verdict_fail"
      ? VERDICT_LABELS.fail
      : r === "verdict_inconclusive"
        ? VERDICT_LABELS.inconclusive
        : STATUS_LABELS[r],
  );
}

/** Sign of a finished run: success, failure, incomplete or stop (only the sign carries the colour); finished with a reserve (`status`), it stays incomplete. */
export function runStateSign(
  s: string | undefined,
  status: ReserveRun | null = null,
): "ok" | "echec" | "incomplet" | "arret" {
  if (s === "completed") return status === null ? "ok" : "incomplet";
  if (s === "failed" || s === "timeout") return "echec";
  if (s === "cancelled") return "arret";
  if (s === "lost") return "echec";
  return "incomplet";
}

const STOP_LABELS: Readonly<Record<string, TextKey>> = {
  steps: "chat:tools.task.stop.steps",
  hard: "chat:tools.task.stop.hard",
  wallclock: "chat:tools.task.stop.wallclock",
  wallclock_hard: "chat:tools.task.stop.wallclock_hard",
  wrap_up: "chat:tools.task.stop.wrap_up",
  ctx_saturated: "chat:tools.task.stop.ctx_saturated",
  gen_cap: "chat:tools.task.stop.gen_cap",
  cycle: "chat:tools.task.stop.cycle",
  empty_choices: "chat:tools.task.stop.empty_choices",
  budget_wrap_up: "chat:tools.task.stop.budget_wrap_up",
};

/** Stop cause; an unknown cause stays as it is. */
export const taskStopLabel = (r: string): string => (Object.hasOwn(STOP_LABELS, r) ? t(STOP_LABELS[r]!) : r);

/** Calls of this launch; the total of resumes by `task_id` is passed separately by the caller. */
export const fmtTaskCalls = (b: BilanTache): string => String(b.tool_calls);

export const fmtTaskDuration = (b: BilanTache): string => fmtElapsed(b.duration_s);

const CHANGE_LABELS: Readonly<Record<string, TextKey>> = {
  created: "chat:message.changed_files.created",
  modified: "chat:tools.task.change_modified",
  deleted: "chat:message.changed_files.deleted",
  moved: "chat:message.changed_files.moved",
};

export const changeLabel = (c: string): string =>
  Object.hasOwn(CHANGE_LABELS, c) ? t(CHANGE_LABELS[c]!) : c;

/** Short summary: files and commits counted; empty if there is nothing. */
export function taskDetailsSummary(b: BilanTache): string {
  const parts: string[] = [];
  const nf = b.files_changed.length;
  const nc = b.git.commits.length;
  if (nf) parts.push(t("chat:tools.task.files", { count: nf }));
  if (nc) parts.push(t("chat:tools.task.commits", { count: nc }));
  if (b.git.index_changed) parts.push(t("chat:tools.task.index_changed"));
  return parts.join(" · ");
}
