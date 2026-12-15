// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/tools/format.ts — formatting of tool steps: arguments, result, compaction, shell console (no Vue, loadable by Node). */
import { ansiToHtml, escapeHtml } from "../../../utils/ansi.ts";
import { fmtTokenCount } from "../../../utils/pure-utils.ts";
import { formatNumber } from "../../../platform/format";
import { activeLanguage, t } from "../../../platform/i18n";
import type { ToolStep, SegmentGroup, CompactionStats } from "./types.ts";
import { log } from "../../../platform/log";

/** An argument value: indented JSON, re-indented JSON string, plain string as is (real line breaks). */
export function fmtToolArgVal(val: unknown): string {
  if (val === null || val === undefined) return String(val);
  if (typeof val === "object") return JSON.stringify(val, null, 2);
  if (typeof val === "string") {
    const t = val.trim();
    if ((t.startsWith("{") && t.endsWith("}")) || (t.startsWith("[") && t.endsWith("]"))) {
      try {
        return JSON.stringify(JSON.parse(t), null, 2);
      } catch (err) {
        log.debug("[chat] value is not JSON", err);
        return val;
      }
    }
    return val;
  }
  return String(val as number | boolean | bigint | symbol);
}

function stringifyValue(v: unknown): string {
  return typeof v === "object" && v !== null ? JSON.stringify(v) : String(v as string);
}

/** Readable tool result; the order of the strategies is the business rule (`error` before the text fields). */
export function formatToolResult(raw: unknown): string {
  if (raw === null || raw === undefined || raw === "") return "--";
  let obj: unknown;
  try {
    obj = JSON.parse(raw as string);
  } catch (err) {
    log.debug("[chat] value is not JSON", err);
    return raw as string;
  }
  if (typeof obj === "string") return obj;
  if (typeof obj !== "object" || obj === null) return String(obj as number | boolean);
  if (Array.isArray(obj)) {
    if (obj.length === 0) return t("chat:tools.result.no_results");
    return obj
      .map((item: unknown) => {
        if (typeof item === "string") return "• " + item;
        if (typeof item === "object" && item !== null) {
          const o = item as Record<string, unknown>;
          const label = o.text || o.content || o.name || o.path || o.value || o.output;
          return "• " + (label !== undefined ? String(label as string) : JSON.stringify(item));
        }
        return "• " + String(item as number);
      })
      .join("\n");
  }
  const o = obj as Record<string, unknown>;
  if (o.error !== undefined) return t("chat:tools.result.error", { message: String(o.error as string) });
  for (const f of ["content", "text", "output", "result", "stdout", "data", "message"]) {
    const v = o[f];
    if (v !== undefined && v !== null && typeof v === "string") {
      const extra = Object.entries(o).filter(([k]) => k !== f && k !== "ok");
      if (extra.length === 0) return v;
      return v + "\n" + extra.map(([k, x]) => `${k}: ${stringifyValue(x)}`).join("\n");
    }
  }
  if (o.ok !== undefined && Object.keys(o).length <= 4) {
    const status = o.ok ? t("chat:tools.result.ok") : t("chat:tools.result.failed");
    const extra = Object.entries(o)
      .filter(([k]) => k !== "ok")
      .map(([k, x]) => `${k}: ${stringifyValue(x)}`)
      .join(" · ");
    return extra ? `${status} -- ${extra}` : status;
  }
  return Object.entries(o)
    .map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v, null, 2) : String(v as string)}`)
    .join("\n");
}

const decimal = (x: number): string => formatNumber(x, { maximumFractionDigits: 1 });
const twoDigits = (n: number): string => String(n).padStart(2, "0");

/** Duration in the interface language: "0.4 s", "1.2 s", "18 s", "1 min 22 s", "2 h 05 min". */
export function fmtDuration(ms: number | null | undefined): string {
  const s = Math.max(0, Number(ms) || 0) / 1000;
  if (s < 0.1) return t("chat:core.duration.under_tenth");
  if (s < 10) return t("chat:core.duration.seconds", { value: decimal(Math.floor(s * 10) / 10) });
  const n = Math.floor(s);
  if (n < 60) return t("chat:core.duration.seconds", { value: n });
  if (n < 3600)
    return t("chat:core.duration.minutes_seconds", {
      minutes: Math.floor(n / 60),
      seconds: twoDigits(n % 60),
    });
  return t("chat:core.duration.hours_minutes", {
    hours: Math.floor(n / 3600),
    minutes: twoDigits(Math.floor((n % 3600) / 60)),
  });
}

/** Abbreviation of the thread's token counters, in the interface language ("32 k", "1.2 M"). */
export function fmtTokensShort(n: number | null | undefined): string {
  return fmtTokenCount(n);
}

export function fmtCompaction(stats: CompactionStats | null | undefined): string {
  if (!stats || !stats.tokens_before) return "";
  const before = fmtTokensShort(stats.tokens_before);
  const after = fmtTokensShort(stats.tokens_after || 0);
  const saved = stats.tokens_saved || 0;
  const pct = stats.tokens_before > 0 ? Math.round((saved / stats.tokens_before) * 100) : 0;
  return pct > 0
    ? t("chat:tools.compression.with_pct", { before, after, pct })
    : t("chat:tools.compression.plain", { before, after });
}

function command(step: ToolStep): string {
  const a = step.args;
  return String((a && (a.command || a.cmd)) || "");
}

const stepCache = new WeakMap<ToolStep, { html: string; last: boolean; language: string }>();

function shellStepHtml(step: ToolStep, last: boolean): string {
  const c = stepCache.get(step);
  const language = activeLanguage.value;
  if (c !== undefined && c.last === last && c.language === language) return c.html;
  let html =
    '<span class="sh-prompt">$</span> <span class="sh-cmd">' + escapeHtml(command(step)) + "</span>\n";
  if (step.shellOut != null && step.shellOut !== "") {
    let out: string;
    try {
      out = ansiToHtml(step.shellOut);
    } catch {
      out = "";
    }
    html += out;
    if (!/\n$/.test(step.shellOut)) html += "\n";
  }
  if (step.status === "running" && last) html += '<span class="sh-cursor">▋</span>';
  else if (step.shellDone && typeof step.shellRc === "number" && step.shellRc !== 0)
    html += '<span class="sh-rc">' + t("chat:tools.console.exit_code", { code: step.shellRc }) + "</span>\n";
  stepCache.set(step, { html, last, language });
  return html;
}

const cacheConsole = new WeakMap<SegmentGroup, { html: string; language: string }>();

/** HTML of a segment's console (`$ cmd`, escaped ANSI output, exit code); cached on the identity of the group and steps. */
export function shellConsoleHtml(grp: SegmentGroup | null | undefined): string {
  if (!grp || !grp.shellRuns || !grp.shellRuns.length) return "";
  const language = activeLanguage.value;
  const c = cacheConsole.get(grp);
  if (c !== undefined && c.language === language) return c.html;
  const n = grp.shellRuns.length;
  const html = grp.shellRuns.map((r, i) => shellStepHtml(r.step, i === n - 1)).join("\n");
  cacheConsole.set(grp, { html, language });
  return html;
}

/** Plain text of the console (commands and outputs, ANSI not interpreted), for the clipboard. */
export function shellConsoleText(grp: SegmentGroup | null | undefined): string {
  const runs = (grp && grp.shellRuns) || [];
  return runs
    .map((r) => {
      let t = "$ " + command(r.step) + "\n";
      const out = r.step.shellOut;
      if (out) t += out + (/\n$/.test(out) ? "" : "\n");
      return t;
    })
    .join("\n");
}
