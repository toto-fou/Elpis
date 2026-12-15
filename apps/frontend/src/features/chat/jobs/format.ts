// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/jobs/format.ts — background jobs display: outcome (exit code, background sub-agent outcome), duration, triggers. */
import type { ResumeJob } from "@elpis/contracts";

import { t } from "../../../platform/i18n";

export const isJobActive = (j: Pick<ResumeJob, "state">): boolean =>
  j.state === "starting" || j.state === "running";

export type JobOutcome = "actif" | "reussi" | "echec" | "arrete" | "perdu";

type OutcomeSource = Pick<ResumeJob, "state" | "exit_code" | "signal" | "kind" | "agent">;

/** Job outcome: an exit with code ≠ 0 or by signal is a failure, not a normal end; a sub-agent succeeds if it finished its work (`done`). */
export function jobOutcome(j: OutcomeSource): JobOutcome {
  if (isJobActive(j)) return "actif";
  if (j.state === "exited" && j.kind === "agent")
    return j.agent?.state === "completed" && (j.agent.status ?? "done") === "done" ? "reussi" : "echec";
  if (j.state === "exited") return j.exit_code === 0 && !j.signal ? "reussi" : "echec";
  if (j.state === "killed") return "arrete";
  return j.state === "lost" ? "perdu" : "echec";
}

/** "10 min 03 s", "42 s", "1 h 02 min"; empty if the duration is unknown. */
export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return "";
  const s = Math.floor(seconds);
  if (s < 60) return `${s} s`;
  const pad = (n: number): string => String(n).padStart(2, "0");
  if (s < 3600) return `${Math.floor(s / 60)} min ${pad(s % 60)} s`;
  return `${Math.floor(s / 3600)} h ${pad(Math.floor((s % 3600) / 60))} min`;
}

/** Duration of a job: elapsed since start if it runs, otherwise total. */
export function jobDuration(j: ResumeJob, nowS: number): string {
  if (j.started_at == null) return "";
  return formatDuration((j.ended_at ?? nowS) - j.started_at);
}

/** Armed trigger, in readable form: "exit" becomes "end of program". */
export function triggerLabel(entry: string): string {
  const [type = "", ...rest] = entry.split(":");
  const arg = rest.join(":");
  switch (type) {
    case "exit":
      return t("chat:jobs.trigger.exit");
    case "match":
      return t("chat:jobs.trigger.match", { arg });
    case "regex":
      return t("chat:jobs.trigger.regex", { arg });
    case "port":
      return t("chat:jobs.trigger.port", { arg });
    case "file":
      return t("chat:jobs.trigger.file", { arg });
    case "idle":
      return t("chat:jobs.trigger.idle", { arg });
    case "timeout":
      return t("chat:jobs.trigger.timeout", { arg });
    default:
      return entry;
  }
}
