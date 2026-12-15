// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/tools/agents.ts — a sub-agent described like a step: what it does, its short summary, its state, and its timeline (narrations and grouped steps) for the agent window. */
import type { ResumeJob } from "@elpis/contracts";

import { fmtTokenCount, tokenBreakdown } from "../../../utils/pure-utils.ts";
import type { NumberedStep } from "../message/timeline.ts";
import {
  runStateLabel,
  reserveLabel,
  readTaskSummary,
  taskDetailsSummary,
  reserveStatus,
} from "./task-summary.ts";
import type { ToolStep, SubAgentRun } from "./types.ts";
import { stepText } from "./verbs.ts";
import { t } from "../../../platform/i18n";
import { log } from "../../../platform/log";

interface AgentEntry {
  text?: string;
  parent?: string;
  tool?: string;
  args_preview?: string;
  status?: string;
  result_preview?: string;
}

type BlockAgent =
  | { k: "texte"; key: string; text: string }
  | { k: "parent"; key: string; text: string }
  | { k: "etapes"; key: string; steps: NumberedStep[] };

const entries = (run: SubAgentRun): AgentEntry[] =>
  (Array.isArray(run.transcript) ? run.transcript : []).filter(
    (e): e is AgentEntry => !!e && typeof e === "object",
  );

// The argument preview is text: parsed back as a JSON object when possible, else kept as the step's object.
function argsRead(preview: string): Record<string, unknown> {
  try {
    const o: unknown = JSON.parse(preview);
    if (o && typeof o === "object" && !Array.isArray(o)) return o as Record<string, unknown>;
  } catch (err) {
    log.debug("[chat] preview is not JSON", err);
  }
  return preview ? { query: preview } : {};
}

const STATUSES: Readonly<Record<string, string>> = { running: "running", cancelled: "stopped" };

/** Tool entry of the layout → displayable step (same grammar as the thread). */
function layoutStep(e: AgentEntry): ToolStep {
  return {
    name: e.tool || t("chat:tools.verbs.tool"),
    status: STATUSES[e.status ?? ""] ?? "done",
    _is_error: e.status === "error",
    args: argsRead(e.args_preview ?? ""),
    result: e.result_preview ?? null,
  };
}

/** Timeline of an agent: narrations and parent messages in place, consecutive steps grouped, numbered over the whole layout. */
export function agentTimeline(run: SubAgentRun): BlockAgent[] {
  const blocks: BlockAgent[] = [];
  let number = 0;
  entries(run).forEach((e, i) => {
    if (e.parent) {
      blocks.push({ k: "parent", key: "p:" + i, text: e.parent });
      return;
    }
    if (e.text) {
      blocks.push({ k: "texte", key: "t:" + i, text: e.text });
      return;
    }
    const step = { step: layoutStep(e), flat: i, number: ++number };
    const last = blocks[blocks.length - 1];
    if (last?.k === "etapes") last.steps.push(step);
    else blocks.push({ k: "etapes", key: "e:" + i, steps: [step] });
  });
  return blocks;
}

/** "Reads query.ts" while the agent works (its step number is shown separately); empty before its first step. */
export function agentCurrentStep(run: SubAgentRun): string {
  const tools = entries(run).filter((e) => e.tool);
  const e = [...tools].reverse().find((x) => x.status === "running") ?? tools[tools.length - 1];
  return e ? stepText(layoutStep(e)) : "";
}

/** Short summary of a finished agent ("2 files · 1 commit", "14 calls") preceded by its state, or by its reserve if it ended without a declared success. */
export function agentShortSummary(run: SubAgentRun): string {
  const h = run.harness;
  const summary = h
    ? taskDetailsSummary(h) || t("chat:tools.agent.calls", { count: h.tool_calls })
    : run.steps_total
      ? t("chat:tools.agent.calls", { count: run.steps_total })
      : "";
  const reserve = reserveStatus(run);
  if (run.state === "completed" && reserve === null)
    return summary || t("chat:tools.task.run_state.completed");
  return [reserve === null ? runStateLabel(run.state) : reserveLabel(reserve), summary]
    .filter(Boolean)
    .join(" · ");
}

interface AgentTokens {
  /** "42.9k tokens": context of the agent's last request as the engine reported it, like the footer of the main message; empty before the first request. */
  usage: string;
  /** Tooltip detail, like the main message's: context, then input and output summed over its engine calls. */
  detail: string;
}

/** Tokens of a sub-agent shown like the main message's: only what the engine reported, the last request's context in view, the totals in the detail. */
export function agentTokens(run: SubAgentRun): AgentTokens {
  const d = tokenBreakdown(run.input_tokens, run.output_tokens, run.cache_tokens, run.think_tokens);
  const ctx = Math.max(0, Number(run.tokens) || 0);
  const k = fmtTokenCount;
  const lines: string[] = [];
  if (ctx > 0) lines.push(t("chat:tools.agent.context_line", { tokens: k(ctx) }));
  if (d.input)
    lines.push(
      d.cache
        ? t("chat:tools.agent.input_cache_line", { tokens: k(d.input), cache: k(d.cache), pct: d.cache_pct })
        : t("chat:tools.agent.input_line", { tokens: k(d.input) }),
    );
  if (d.output)
    lines.push(
      d.thinking
        ? t("chat:tools.agent.output_thinking_line", {
            tokens: k(d.output),
            thinking: k(d.thinking),
            response: k(d.response),
          })
        : t("chat:tools.agent.output_line", { tokens: k(d.output) }),
    );
  return {
    usage: ctx > 0 ? t("chat:tools.agent.tokens_short", { tokens: k(ctx) }) : "",
    detail: lines.join("\n"),
  };
}

const nb = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** Background sub-agent seen through its job: live progress, then final state (harness status, report, tokens) once the turn ends or the page reloads; any other run as is. */
export function withBackgroundJob<T extends SubAgentRun>(run: T, jobs: readonly ResumeJob[]): T {
  if (!run.background || !jobs.length) return run;
  const job = jobs.find(
    (j) => j.kind === "agent" && (j.id === run.job_id || (run.id && j.agent?.child_id === run.id)),
  );
  const d = job?.agent;
  if (!job || !d) return run;
  const active = job.state === "running" || job.state === "starting";
  const addTokens = (a: number | null | undefined, b: number | undefined): number | undefined =>
    b === undefined ? (a ?? undefined) : Math.max(a ?? 0, b);
  const vu: SubAgentRun = {
    ...run,
    id: run.id || d.child_id,
    tokens: addTokens(run.tokens, nb(d.context_tokens)) ?? null,
    input_tokens: addTokens(run.input_tokens, nb(d.input_tokens)) ?? null,
    output_tokens: addTokens(run.output_tokens, nb(d.output_tokens)) ?? null,
    cache_tokens: addTokens(run.cache_tokens, nb(d.cache_tokens)) ?? null,
    think_tokens: addTokens(run.think_tokens, nb(d.think_tokens)) ?? null,
  };
  if (active) {
    if (run.state !== "running") return run;
    if (typeof d.step === "number" && (run.progress?.step ?? 0) < d.step)
      vu.progress = { step: d.step, max_steps: d.max_steps ?? run.progress?.max_steps ?? null };
    if (typeof run.startedAt !== "number" && typeof d.started_at === "number")
      vu.startedAt = d.started_at * 1000;
    return vu as T;
  }
  const summary = readTaskSummary(d.harness);
  const outcome = d.result;
  vu.state =
    job.state === "lost"
      ? "lost"
      : d.state && d.state !== "running"
        ? d.state
        : job.state === "killed"
          ? "cancelled"
          : "completed";
  vu.progress = null;
  vu.cancelRequested = false;
  if (typeof d.tool_calls === "number") vu.steps_total = d.tool_calls;
  if (typeof d.duration_s === "number") vu.duration_ms = Math.round(d.duration_s * 1000);
  if (summary) vu.harness = summary;
  if (!run.result && typeof outcome === "string") vu.result = outcome;
  return vu as T;
}
