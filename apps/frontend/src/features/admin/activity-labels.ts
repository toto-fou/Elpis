// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/activity-labels.ts — labels and tints of the statuses and kinds of runs and tool calls (Activity). */

import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";

const STATUS_LABELS: Readonly<Record<string, TextKey>> = {
  ok: "admin:runs.status.ok",
  error: "admin:runs.status.error",
  cancelled: "admin:runs.status.cancelled",
  timeout: "admin:runs.status.timeout",
  running: "admin:runs.status.running",
  lost: "admin:runs.status.lost",
  blocked: "admin:runs.status.blocked",
};
const KIND_LABELS: Readonly<Record<string, TextKey>> = {
  chat: "admin:runs.kind.chat",
  routine: "admin:runs.kind.routine",
  subagent: "admin:runs.kind.subagent",
  compaction: "admin:runs.kind.compaction",
  image: "admin:runs.kind.image",
};

export const statusLabel = (s: string): string => (STATUS_LABELS[s] ? t(STATUS_LABELS[s]) : s);
export const kindLabel = (k: string): string => (KIND_LABELS[k] ? t(KIND_LABELS[k]) : k);

/** Class of a run's badge. */
export function runStateClass(s: string): string {
  if (s === "ok") return "";
  if (s === "running") return "sup-etat--info";
  return s === "cancelled" ? "sup-etat--warn" : "sup-etat--danger";
}

/** Class of a tool call's badge. */
export function toolStateClass(s: string): string {
  if (s === "error") return "sup-etat--danger";
  return s === "blocked" || s === "timeout" ? "sup-etat--warn" : "";
}

/** Format of a run id (same rule as the server); a fallback such as "chat" is not one. */
export const isRunId = (id: unknown): id is string =>
  typeof id === "string" && /^[a-z]{1,16}-[A-Za-z0-9_-]{1,64}$/u.test(id);
