// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/routines/run-log.ts — run log display: labels, classes, durations, response text and preview. */
import type { RoutineRunReason } from "@elpis/contracts";

import { formatDateTime, formatDecimals } from "../../platform/format";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";

interface DisplayableRun {
  status?: string | null;
  summary?: string | null;
  error?: string | null;
  files?: unknown[] | null;
}

/** The server truncates the summary to 4000 characters. */
const RUN_SUMMARY_CAP = 4000;

const STATUS_LABELS: Readonly<Record<string, TextKey>> = {
  ok: "routines:status.ok",
  error: "routines:status.error",
  running: "routines:status.running",
  waiting: "routines:status.waiting",
  skipped: "routines:status.skipped",
  orphaned: "routines:status.orphaned",
  cancelled: "routines:status.cancelled",
};

const REASONS: Readonly<Record<RoutineRunReason, TextKey>> = {
  account_not_found: "routines:reason.account_not_found",
  account_recheck: "routines:reason.account_recheck",
  account_suspended: "routines:reason.account_suspended",
  already_active: "routines:reason.already_active",
  chain_depth: "routines:reason.chain_depth",
  deleted: "routines:reason.deleted",
  disabled: "routines:reason.disabled",
  engine_not_allowed: "routines:reason.engine_not_allowed",
  engine_unavailable: "routines:reason.engine_unavailable",
  engine_unreachable: "routines:reason.engine_unreachable",
  interrupted: "routines:reason.interrupted",
  no_slot: "routines:reason.no_slot",
  not_allowed: "routines:reason.not_allowed",
  process_stopped: "routines:reason.process_stopped",
  settings_unreadable: "routines:reason.settings_unreadable",
  slot_timeout: "routines:reason.slot_timeout",
  stopped_by_server: "routines:reason.stopped_by_server",
};

const STATUS_CLASSES: Readonly<Record<string, string>> = {
  ok: "bg-emerald-100 text-emerald-700",
  error: "bg-red-100 text-red-700",
  running: "bg-blue-100 text-blue-700",
  waiting: "bg-blue-50 text-blue-700",
  skipped: "bg-slate-100 text-slate-500",
  orphaned: "bg-amber-100 text-amber-700",
  cancelled: "bg-slate-200 text-slate-600",
};

export function statusLabel(status: unknown): string {
  const s = typeof status === "string" ? status : "";
  const key = STATUS_LABELS[s];
  return key ? t(key) : s || "—";
}

export function statusClass(status: unknown): string {
  return (typeof status === "string" ? STATUS_CLASSES[status] : undefined) || "bg-slate-100 text-slate-500";
}

export function formatRunTime(ts: number | null | undefined): string {
  if (!ts) return "—";
  try {
    return formatDateTime(new Date(ts * 1000));
  } catch (err) {
    if (!(err instanceof RangeError)) throw err;
    return "—";
  }
}

/** Switches s → min → h at the usual thresholds. */
export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "—";
  if (ms < 1000) return t("routines:duration.ms", { value: ms });
  const s = ms / 1000;
  if (s < 90) return t("routines:duration.seconds", { value: formatDecimals(s, 1) });
  const m = s / 60;
  if (m < 90) return t("routines:duration.minutes", { value: Math.round(m) });
  const h = Math.floor(m / 60);
  return t("routines:duration.hours", { hours: h, minutes: String(Math.round(m % 60)).padStart(2, "0") });
}

export function formatRelativeTime(ts: unknown, now = Date.now()): string {
  if (typeof ts !== "number" || !ts) return "";
  const s = Math.max(0, Math.floor(now / 1000 - ts));
  if (s < 60) return t("routines:time.just_now");
  if (s < 3600) return t("routines:time.minutes_ago", { value: Math.floor(s / 60) });
  if (s < 86400) return t("routines:time.hours_ago", { value: Math.floor(s / 3600) });
  return t("routines:time.days_ago", { value: Math.floor(s / 86400) });
}

/** Removes the reasoning left in summaries persisted before the server cleaned them. */
export function stripThinking(text: string | null | undefined): string {
  let s = String(text || "");
  if (!/<think>|<\|thinking\|>/i.test(s)) return s;
  s = s.replace(/<think>[\s\S]*?<\/think>/gi, "");
  s = s.replace(/<\|thinking\|>[\s\S]*?<\|\/thinking\|>/gi, "");
  s = s.replace(/<think>[\s\S]*$/i, "");
  s = s.replace(/<\|thinking\|>[\s\S]*$/i, "");
  return s.trim();
}

export function runIsMarkdown(run: DisplayableRun | null | undefined): boolean {
  return !!run && run.status !== "error" && run.status !== "orphaned" && run.status !== "skipped";
}

/** Error of a run as shown: a reason of the server in the interface's language, then its detail; any other text as it is. */
export function runReason(error: string | null | undefined): string {
  const text = error || "";
  const [code = "", ...detail] = text.split("\n");
  return Object.hasOwn(REASONS, code) ? [t(REASONS[code as RoutineRunReason]), ...detail].join("\n") : text;
}

/** Final response, or error / reason for giving up depending on the status. */
export function runDetailText(run: DisplayableRun | null | undefined): string {
  if (!run) return "";
  if (run.status === "error" || run.status === "orphaned" || run.status === "skipped")
    return runReason(run.error);
  return stripThinking(run.summary || "");
}

/** One-line preview: the Markdown is flattened. */
export function runPreview(run: DisplayableRun | null | undefined): string {
  const text = runDetailText(run);
  if (!text || !runIsMarkdown(run)) return text;
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/^\s*\|.*$/gm, " ")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s{0,3}[-*+]\s+/gm, "")
    .replace(/[`*_>#]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Measured on the raw summary: the server truncates before the thinking is removed. */
export function runIsTruncated(run: DisplayableRun | null | undefined): boolean {
  return runIsMarkdown(run) && String(run?.summary || "").length >= RUN_SUMMARY_CAP;
}

export function runFiles(run: DisplayableRun | null | undefined): string[] {
  return run && Array.isArray(run.files) ? run.files.map(String) : [];
}

export function fileBaseName(p: string | null | undefined): string {
  const s = String(p || "");
  const i = Math.max(s.lastIndexOf("/"), s.lastIndexOf("\\"));
  return (i >= 0 ? s.slice(i + 1) : s) || s;
}
