// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/tools/output.ts — what a step produced, in short: last lines of its live output, summary of its result. */
import type { ToolStep } from "./types.ts";
import { t } from "../../../platform/i18n";
import { log } from "../../../platform/log";

const LENGTH = 90;
const short = (t: string): string => (t.length > LENGTH ? t.slice(0, LENGTH - 1) + "…" : t);
const lines = (t: string): string[] =>
  t
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

/** Last output lines of a running step (console without ANSI sequences, log, progress). */
export function lastLines(s: ToolStep, n = 2): string[] {
  // eslint-disable-next-line no-control-regex -- console ANSI sequences stripped
  const console = lines((s.shellOut ?? "").replace(/\u001b\[[0-9;?]*[A-Za-z]/g, ""));
  if (console.length) return console.slice(-n);
  const journal = (s.logs ?? []).map((l) => l.message).filter(Boolean);
  if (journal.length) return journal.slice(-n);
  return s.progressInfo?.message ? [s.progressInfo.message] : [];
}

/** Object content of a result (object, or JSON string), `null` otherwise. */
export function asObject(r: unknown): Record<string, unknown> | null {
  if (r && typeof r === "object") return r as Record<string, unknown>;
  if (typeof r !== "string") return null;
  try {
    const o: unknown = JSON.parse(r);
    return o && typeof o === "object" ? (o as Record<string, unknown>) : null;
  } catch (err) {
    log.debug("[chat] output is not JSON", err);
    return null;
  }
}

/** One line on the result of a finished step: error, exit code and last line, summary, or first line. */
export function resultSummary(s: ToolStep): string {
  if (s.status === "running") return "";
  if (s.status === "stopped") return t("chat:tools.step.stopped");
  const o = asObject(s.result);
  if (o) {
    const error = o["error"] ?? o["message"];
    if (s._is_error && typeof error === "string" && error.trim()) return short(lines(error)[0] ?? "");
    if (typeof o["exit_code"] === "number") {
      const end = lines(String(o["stdout"] || o["stderr"] || "")).at(-1);
      return short(`${t("chat:tools.result.exit_code", { code: o["exit_code"] })}${end ? " · " + end : ""}`);
    }
    if (typeof o["summary"] === "string" && o["summary"].trim()) return short(o["summary"]);
  }
  const first = typeof s.result === "string" ? lines(s.result)[0] : "";
  return first
    ? short(first)
    : s._is_error
      ? t("chat:tools.result.failed_short")
      : t("chat:tools.result.done_short");
}
