// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/page/dock.ts — composer activity dock: agents and commands of the current turn (and what still runs from an earlier turn), their state, order, meta and the collapsed-tab summary. */
import type { ResumeJob } from "@elpis/contracts";

import type { ChatMessageData } from "../core/types";
import { jobDuration, jobOutcome, isJobActive } from "../jobs/format";
import type { JobOutcome } from "../jobs/format";
import { t } from "../../../platform/i18n";

import { jobOfStep } from "../message/background-tasks";
import { withBackgroundJob, agentShortSummary, agentCurrentStep, agentTokens } from "../tools/agents";
import { runStateSign, reserveStatus } from "../tools/task-summary";
import { fmtDuration } from "../tools/format";
import type { SubAgentRun } from "../tools/types";

export type DockState = "cours" | "attente" | "fini" | "partiel" | "erreur" | "arrete";

interface BaseDock {
  key: string;
  state: DockState;
  name: string;
  /** Agent label, or the command when it differs from the name. */
  label: string;
  /** Second line: current step, last output line, report or cause. */
  line: string;
  /** A detail exists: agent window (started or with a transcript), command log (editor active). */
  hasDetail: boolean;
}

export type DockEntry =
  | (BaseDock & { kind: "agent"; idx: number; ri: number; run: SubAgentRun })
  | (BaseDock & { kind: "commande"; job: ResumeJob });

export const isActive = (e: { state: DockState }): boolean => e.state === "cours" || e.state === "attente";

const RUN_STATES = { ok: "fini", echec: "erreur", incomplet: "partiel", arret: "arrete" } as const;
const JOB_STATES: Readonly<Record<JobOutcome, DockState>> = {
  actif: "cours",
  reussi: "fini",
  echec: "erreur",
  perdu: "erreur",
  arrete: "arrete",
};

function agent(idx: number, ri: number, run: SubAgentRun): DockEntry {
  const state: DockState =
    run.state === "running"
      ? run.id
        ? "cours"
        : "attente"
      : RUN_STATES[runStateSign(run.state, reserveStatus(run))];
  const rest = state === "partiel" ? run.harness?.remaining_work : "";
  const line =
    run.cancelRequested && isActive({ state })
      ? t("chat:page.dock.stop_requested")
      : state === "cours"
        ? (agentCurrentStep(run) || t("chat:page.dock.starting")) +
          (run.background ? " · " + t("chat:page.dock.in_background") : "")
        : state === "attente"
          ? t("chat:page.dock.waiting_slot")
          : rest
            ? t("chat:page.dock.remaining", { work: rest })
            : agentShortSummary(run);
  const hasDetail = state === "cours" || !!run.transcript?.length;
  return {
    kind: "agent",
    key: `a:${idx}:${ri}`,
    state,
    name: run.agent || "agent",
    label: run.label || "",
    line,
    hasDetail,
    idx,
    ri,
    run,
  };
}

function command(j: ResumeJob, editor: boolean): DockEntry {
  const name = j.label || j.command;
  return {
    kind: "commande",
    key: "j:" + j.id,
    state: JOB_STATES[jobOutcome(j)],
    name,
    label: j.command !== name ? j.command : "",
    line: j.last_line,
    hasDetail: editor,
    job: j,
  };
}

const RANK: Readonly<Record<DockState, number>> = {
  cours: 0,
  attente: 1,
  fini: 2,
  partiel: 2,
  erreur: 2,
  arrete: 2,
};

/** Dock entries (agent at its `task` call, command at its launch; a background agent is not a command), since the last user message (a wake-up is not one), plus what still runs before it: running, then waiting, in launch order, then the finished ones, most recent first. */
export function dockEntries(
  messages: readonly unknown[],
  jobs: readonly ResumeJob[],
  editor: boolean,
): DockEntry[] {
  const list = messages as readonly ChatMessageData[];
  const start = list.findLastIndex((m) => m.role === "user" && m.origin !== "job_wake") + 1;
  const launched: DockEntry[] = [];
  const seen = new Set<string>();
  list.forEach((m, idx) => {
    if (m.role !== "assistant") return;
    const inTurn = idx >= start;
    const runs: readonly SubAgentRun[] = m.taskRuns ?? [];
    const byCall = new Map(runs.map((r, ri) => [r.callId, ri]));
    const placed = new Set<number>();
    // A previous turn keeps only its background agents that still run.
    const placeAgent = (ri: number): void => {
      const raw = runs[ri];
      if (!raw || placed.has(ri)) return;
      placed.add(ri);
      const run = withBackgroundJob(raw, jobs);
      if (inTurn || (run.background && run.state === "running")) launched.push(agent(idx, ri, run));
    };
    for (const s of m.toolSteps ?? []) {
      const ri = s.callId ? byCall.get(s.callId) : undefined;
      if (ri !== undefined) placeAgent(ri);
      const j = jobOfStep(s, jobs);
      if (j && j.kind !== "agent" && !seen.has(j.id) && (inTurn || isJobActive(j))) {
        seen.add(j.id);
        launched.push(command(j, editor));
      }
    }
    runs.forEach((_, ri) => placeAgent(ri));
  });
  for (const j of jobs)
    if (j.kind !== "agent" && isJobActive(j) && !seen.has(j.id)) launched.push(command(j, editor));
  const actives = launched.filter(isActive).sort((a, b) => RANK[a.state] - RANK[b.state]);
  return [...actives, ...launched.filter((e) => !isActive(e)).reverse()];
}

/** Meta on the right of the line: tokens and step of a running agent, duration and tokens of a finished agent; duration of a command (exit code if it failed). */
export function dockMeta(e: DockEntry, nowS: number): string {
  if (e.kind === "agent") {
    if (e.state === "attente") return "";
    const r = e.run;
    const tokens = agentTokens(r).usage;
    const p = r.progress;
    const parts =
      e.state === "cours"
        ? [tokens, p?.step ? `${p.step}${p.max_steps ? "/" + p.max_steps : ""}` : ""]
        : [r.duration_ms ? fmtDuration(r.duration_ms) : "", tokens];
    return parts.filter(Boolean).join(" · ");
  }
  const j = e.job;
  const code =
    e.state === "erreur"
      ? j.signal || (j.exit_code == null ? "" : t("chat:page.dock.exit_code", { code: j.exit_code }))
      : "";
  return [code, jobDuration(j, nowS)].filter(Boolean).join(" · ");
}

/** Collapsed tab: short label ("5 running", "2 waiting", "Done · 1 error") and full sentence ("2 agents · 3 commands running"). */
export function dockSummary(entries: readonly DockEntry[]): { short: string; phrase: string } {
  const running = entries.filter((e) => e.state === "cours");
  const waiting = entries.filter((e) => e.state === "attente").length;
  const errors = entries.filter((e) => e.state === "erreur").length;
  if (running.length) {
    const agents = running.filter((e) => e.kind === "agent").length;
    const commands = running.length - agents;
    const who = [
      agents ? t("chat:page.dock.agents_count", { count: agents }) : "",
      commands ? t("chat:page.dock.commands_count", { count: commands }) : "",
    ];
    return {
      short: t("chat:page.dock.summary_running", { count: running.length }),
      phrase: t("chat:page.dock.sentence_running", { what: who.filter(Boolean).join(" · ") }),
    };
  }
  const short = waiting
    ? t("chat:page.dock.summary_waiting", { count: waiting })
    : errors
      ? t("chat:page.dock.summary_done_errors", {
          errors: t("chat:page.dock.errors_count", { count: errors }),
        })
      : t("chat:page.dock.summary_done");
  return { short, phrase: short };
}
