// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/tools/step-sign.ts — state a step shows, its time, and the step a folded batch puts in front. */
import { t } from "../../../platform/i18n";
import { fmtDuration } from "./format";
import type { ToolStep } from "./types";

export type StepSign = "pending" | "running" | "failed" | "stopped" | "done";
type Signed = Pick<ToolStep, "status" | "approvalPending" | "_is_error">;

/** State of a step. */
export function stepSign(s: Signed): StepSign {
  if (s.status === "stopped") return "stopped";
  if (s.status !== "running") return s._is_error ? "failed" : "done";
  return s.approvalPending ? "pending" : "running";
}

/** Step of a batch in front: the one that waits for the user, else the last one at work. */
export function stepInFront<E extends { step: Signed }>(steps: readonly E[]): E | null {
  const last = (sign: StepSign): E | undefined => steps.findLast((e) => stepSign(e.step) === sign);
  return last("pending") ?? last("running") ?? null;
}

/** Time of a step: that it waits for the user, since its start while it runs, then its own. */
export function stepTime(s: ToolStep, now: number): string {
  if (stepSign(s) === "pending") return t("chat:approval.state.pending");
  const since = typeof s.startedAt === "number" ? now - s.startedAt : null;
  const ms = s.status === "running" ? since : s.durationMs;
  return typeof ms === "number" ? fmtDuration(ms) : "";
}
