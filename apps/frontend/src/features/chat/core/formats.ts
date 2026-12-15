// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/core/formats.ts — pure chat formats and labels (ported from `app-chat.js`): message metrics, live status, tool pills, compaction and tool-loop labels, category tints. */
import { fmtElapsed, fmtTokenCount, tokenBreakdown } from "../../../utils/pure-utils.ts";
import { fmtDuration } from "../tools/format.ts";
import type { TokenDetail } from "../../../utils/pure-utils.ts";
import { modelLoadingLabel } from "../display.ts";
import type { ChatStep, ChatMessageData, Dict } from "./types.ts";
import { formatDateTime, formatNumber } from "../../../platform/format";
import { t } from "../../../platform/i18n";
import type { TextKey } from "../../../platform/i18n";
import { log } from "../../../platform/log";

const STOP_LABELS: Readonly<Record<string, TextKey>> = {
  steps: "chat:core.tool_limit.steps",
  hard: "chat:core.tool_limit.hard",
  wallclock: "chat:core.tool_limit.wallclock",
  wrap_up: "chat:core.tool_limit.wrap_up",
  ctx_saturated: "chat:core.tool_limit.ctx_saturated",
  gen_cap: "chat:core.tool_limit.gen_cap",
  cycle: "chat:core.tool_limit.cycle",
  empty_choices: "chat:core.tool_limit.empty_choices",
};

/** Label of the "tool loop stopped" banner according to the real cause of the stop. */
export function toolLimitLabel(stats: { stop_reason?: unknown } | null | undefined): string {
  const k = stats?.stop_reason;
  return t(
    typeof k === "string" && Object.hasOwn(STOP_LABELS, k) ? STOP_LABELS[k]! : "chat:core.tool_limit.default",
  );
}

const COMPRESSION_REASONS: Readonly<Record<string, TextKey>> = {
  no_token_gain: "chat:core.compaction_skip.no_token_gain",
  summary_invalid_format: "chat:core.compaction_skip.summary_invalid_format",
  summary_too_short: "chat:core.compaction_skip.summary_too_short",
  summary_truncated: "chat:core.compaction_skip.summary_truncated",
  nothing_to_compress: "chat:core.compaction_skip.nothing_to_compress",
  disabled: "chat:core.compaction_skip.disabled",
  max_rounds_reached: "chat:core.compaction_skip.max_rounds_reached",
  threshold_not_reached: "chat:core.compaction_skip.threshold_not_reached",
  gain_too_small: "chat:core.compaction_skip.gain_too_small",
  persist_failed: "chat:core.compaction_skip.persist_failed",
};

/** Label of a compaction that was attempted but not applied. */
export function compactionSkipLabel(reason: unknown): string {
  const r = String(reason || "");
  if (Object.hasOwn(COMPRESSION_REASONS, r)) return t(COMPRESSION_REASONS[r]!);
  if (r.startsWith("llm_error")) return t("chat:core.compaction_skip.llm_error");
  if (r.startsWith("exception")) return t("chat:core.compaction_skip.exception");
  return t("chat:tools.step.not_applied");
}

/** Short timestamp of a persisted notice ("12/07 22:41"). */
export function fmtNoticeTs(ts: unknown): string {
  if (!ts) return "";
  try {
    return formatDateTime(new Date(Number(ts) * 1000), {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch (err) {
    log.debug("[chat] timestamp not formattable", err);
    return "";
  }
}

/** Abbreviated token count, in the interface language ("1.2 k", "3 M"). */
export function fmtTokens(n: unknown): string {
  return fmtTokenCount(n);
}

export function fmtToolMs(ms: unknown): string {
  return fmtDuration(Number(ms) || 0);
}

export function fmtCtxUsage(u: { used?: unknown; total?: unknown } | null | undefined): string {
  if (!u || !(Number(u.total) > 0)) return "";
  return `${fmtTokens(u.used)}/${fmtTokens(u.total)}`;
}

export function fmtKvCache(metrics: Dict | null | undefined): string {
  const kv = metrics?.["kv_cache"] as { used?: unknown; total?: unknown } | null | undefined;
  if (!kv || !kv.total) return "";
  return `${fmtTokens(kv.used)}/${fmtTokens(kv.total)}`;
}

const count = (x: unknown): number => Number(x) || 0;

/** Reasoning tokens of a message, or 0 (old messages without a measure). */
export function thinkingTokensOf(m: Dict | null | undefined): number {
  const t = m?.["thinking_tokens"];
  return typeof t === "number" && t > 0 ? t : 0;
}

export function fmtThinkingTokens(m: Dict | null | undefined): string {
  const n = thinkingTokensOf(m);
  if (!n) return "";
  return (m?.["thinking_tokens_estimated"] ? "≈ " : "") + formatNumber(n);
}

// An Anthropic entry from before normalisation does not count the cache: it is rebuilt.
function posted(m: Dict | null | undefined): TokenDetail {
  let inp = count(m?.["input_tokens"]);
  const read = count(m?.["cache_read_input_tokens"]);
  if (read > inp) inp += read + count(m?.["cache_creation_input_tokens"]);
  return tokenBreakdown(inp, m?.["output_tokens"], read, thinkingTokensOf(m), m?.["tool_input_tokens"]);
}

export function cachePctOf(m: Dict | null | undefined): number {
  if (!m || !(count(m["cache_read_input_tokens"]) > 0) || !(count(m["input_tokens"]) > 0)) return 0;
  return posted(m).cache_pct;
}

export interface CacheConversation {
  read: number;
  entry: number;
  pct: number;
}

/** Cache reused by the chosen model in the conversation (all models if `model` is empty); null if no token was read back. */
export function conversationCacheOf(
  messages: readonly ChatMessageData[],
  model: string,
): CacheConversation | null {
  let read = 0;
  let entry = 0;
  for (const m of messages) {
    if (m.role !== "assistant" || !m.metrics) continue;
    if (model && m.metrics["model"] !== model) continue;
    const b = posted(m.metrics);
    read += b.cache;
    entry += b.input;
  }
  return read > 0 && entry > 0 ? { read, entry, pct: Math.round((read / entry) * 100) } : null;
}

export function cacheTitle(m: Dict | null | undefined): string {
  const b = posted(m);
  return t("chat:core.metrics.cache_title", {
    input: formatNumber(b.input),
    cache: formatNumber(b.cache),
    useful: formatNumber(b.input_new),
  });
}

/** Metrics tooltip: input, output, cache created, total, end-of-turn context, segments. */
export function metricsTooltip(m: Dict | null | undefined): string {
  if (!m) return "";
  const nb = (x: unknown): string => formatNumber(Math.max(0, Number(x) || 0));
  const lines: string[] = [];
  const duration = m["duration"];
  lines.push(
    t("chat:core.metrics.model", { model: String(m["model"] || "?") }) +
      (duration ? " · " + fmtElapsed(duration) : ""),
  );
  const thinking = thinkingTokensOf(m);
  const b = posted(m);
  if (b.input) {
    const d: string[] = [];
    if (b.cache) d.push(t("chat:core.metrics.part_cache", { value: nb(b.cache), pct: b.cache_pct }));
    d.push(t("chat:core.metrics.part_useful", { value: nb(b.input_new) }));
    if (b.tools) d.push(t("chat:core.metrics.part_tools", { value: nb(b.tools) }));
    if (m["read_tps"]) d.push(t("chat:core.metrics.part_rate", { rate: String(m["read_tps"]) }));
    lines.push(t("chat:core.metrics.line_input", { value: nb(b.input), parts: d.join(" · ") }));
  }
  if (b.output) {
    const d: string[] = [];
    if (thinking) {
      d.push(t("chat:core.metrics.part_thinking", { value: fmtThinkingTokens(m) }));
      const rep = m["response_tokens"];
      d.push(t("chat:core.metrics.part_answer", { value: nb(typeof rep === "number" ? rep : b.response) }));
    }
    if (m["write_tps"]) d.push(t("chat:core.metrics.part_rate", { rate: String(m["write_tps"]) }));
    lines.push(
      d.length
        ? t("chat:core.metrics.line_output_parts", { value: nb(b.output), parts: d.join(" · ") })
        : t("chat:core.metrics.line_output", { value: nb(b.output) }),
    );
  }
  if (count(m["cache_creation_input_tokens"]) > 0)
    lines.push(t("chat:core.metrics.line_cache_written", { value: nb(m["cache_creation_input_tokens"]) }));
  const last = m["last_prompt_tokens"];
  if (typeof last === "number" && m["input_tokens"] && m["input_tokens"] !== last) {
    const it = count(m["iterations"]);
    lines.push(
      it > 1
        ? t("chat:core.metrics.line_cumulative", { count: it })
        : t("chat:core.metrics.line_cumulative_several"),
    );
  }
  const kv = m["kv_cache"] as { used?: unknown; total?: unknown; pct?: unknown } | null | undefined;
  if (kv && count(kv.total) > 0)
    lines.push(
      t("chat:core.metrics.line_context", { used: nb(kv.used), total: nb(kv.total), pct: String(kv.pct) }),
    );
  else if (typeof last === "number" && last > 0)
    lines.push(t("chat:core.metrics.line_context_last", { value: nb(last) }));
  if (count(m["segments"]) > 1)
    lines.push(t("chat:core.metrics.line_segments", { count: count(m["segments"]) }));
  return lines.join("\n");
}

/** Reasoning duration of a message, or '' while it is not known. */
export function fmtThinkingMeta(msg: ChatMessageData | null | undefined): string {
  if (!msg || !msg.thinking) return "";
  if (typeof msg._thinkingMs === "number") return fmtDuration(msg._thinkingMs);
  if (msg._thinkingStartedAt && msg._thinkingEndedAt)
    return fmtDuration(msg._thinkingEndedAt - msg._thinkingStartedAt);
  return "";
}

/** Most telling argument of a tool call (basename for a path), 40 characters at most. */
export function toolKeyArg(step: { args?: unknown } | null | undefined): string {
  const a = (step?.args && typeof step.args === "object" ? step.args : {}) as Dict;
  let v: unknown =
    a["path"] ||
    a["filename"] ||
    a["file"] ||
    a["query"] ||
    a["q"] ||
    a["name"] ||
    a["url"] ||
    a["cmd"] ||
    a["command"] ||
    a["pattern"] ||
    a["branch"] ||
    a["repo"] ||
    a["message"] ||
    "";
  if (Array.isArray(v)) v = v[0] || "";
  let s = String(v == null ? "" : v)
    .trim()
    .replace(/\s+/g, " ");
  if (!s) return "";
  if (s.includes("/")) s = s.split("/").filter(Boolean).pop() || s;
  return s.length > 40 ? s.slice(0, 40) + "…" : s;
}

interface PhaseChat {
  kind: string;
  label: string;
  /** What a screen reader hears instead of the label (the waiting phrase is for the eyes only). */
  spoken?: string;
}

/** The turn's waiting phrase, if it drew one. */
function waitingPhrase(msg: ChatMessageData): string | null {
  return msg._waitPhrase ? t(msg._waitPhrase) : null;
}

/** "Thinking" phase: the turn's phrase when it has one, the plain word otherwise. */
function thinkPhase(msg: ChatMessageData): PhaseChat {
  const phrase = waitingPhrase(msg);
  return phrase
    ? { kind: "think", label: phrase, spoken: t("chat:stream.thinking.default") }
    : { kind: "think", label: t("chat:core.status.thinking") };
}

const EXCLUDED_PILL = new Set(["compression", "memory", "todo"]);

/** Live phase of an assistant message (running tool, prefill, reasoning, normalised raw status). */
export function statusPhase(msg: ChatMessageData | null | undefined): PhaseChat | null {
  if (!msg || msg._imageTurn) return null;
  if (msg._modelLoad) return { kind: "wait", label: modelLoadingLabel(msg._modelLoad) };
  const steps = msg.toolSteps && msg.toolSteps.length ? msg.toolSteps : null;
  let inProgress: ChatStep | null = null;
  if (steps)
    for (let i = steps.length - 1; i >= 0; i--) {
      const s = steps[i];
      if (s && s.status === "running") {
        inProgress = s;
        break;
      }
    }
  if (inProgress && inProgress._kind === "task") return null;
  if (inProgress && !EXCLUDED_PILL.has(inProgress._kind || "")) {
    const arg = toolKeyArg(inProgress);
    return {
      kind: "tool",
      label: arg ? `${inProgress.name} · ${arg}` : inProgress.name || t("chat:core.status.tool"),
    };
  }
  const s0 = (msg._statusLine || "").trim();
  if (s0 && msg._statusKind === "delta") return { kind: "tool", label: s0 };
  if (msg._pendingPreContent) return null;
  if (typeof msg._prefillPct === "number" && msg._prefillPct < 100) {
    const c = msg._prefillCachePct;
    const pct = msg._prefillPct;
    const phrase = waitingPhrase(msg);
    if (phrase)
      return {
        kind: "think",
        label: c
          ? t("chat:core.status.prefill_phrase_cache", { phrase, pct, cache: c })
          : t("chat:core.status.prefill_phrase", { phrase, pct }),
        spoken: t("chat:stream.thinking.default"),
      };
    return {
      kind: "think",
      label: c
        ? t("chat:core.status.prefill_cache", { pct, cache: c })
        : t("chat:core.status.prefill", { pct }),
    };
  }
  if (msg.thinking && !msg.content) return thinkPhase(msg);
  const s = (msg._statusLine || "").trim();
  if (!s) return null;
  if (msg._statusKind === "think") return thinkPhase(msg);
  const a = (...xs: string[]): boolean => xs.some((x) => s.includes(x));
  if (a("Connexion", "Connecté", "MCP", "prêt"))
    return { kind: "connect", label: t("chat:core.status.connecting") };
  if (a("attente")) return { kind: "wait", label: t("chat:core.status.waiting") };
  if (a("Génération", "Generation", "Réflexion", "eflexion")) return thinkPhase(msg);
  return { kind: "run", label: s };
}

/** Phosphor class of a tool name (substring match, gear by default). */
export function toolIconFor(name: unknown): string {
  const n = String(name || "").toLowerCase();
  const a = (...xs: string[]): boolean => xs.some((x) => n.includes(x));
  if (n === "shell_job") return "ph-timer";
  if (n === "task_status" || n === "task_wait") return "ph-hourglass-medium";
  if (n === "task_send") return "ph-chat-circle-text";
  if (a("search", "grep", "find")) return "ph-magnifying-glass";
  if (a("write", "save", "create")) return "ph-pencil-simple-line";
  if (a("edit", "replace", "patch")) return "ph-pencil-simple";
  if (a("read", "view", "cat")) return "ph-eye";
  if (a("delete", "rm", "remove")) return "ph-trash";
  if (a("bash", "shell", "exec", "run", "command")) return "ph-terminal";
  if (a("git")) return "ph-git-branch";
  if (a("http", "fetch", "curl", "web", "browser")) return "ph-globe";
  if (a("memory", "todo")) return "ph-database";
  if (a("chart", "plot", "graph")) return "ph-chart-bar";
  if (a("mkdir", "folder", "dir")) return "ph-folder-simple";
  if (a("move", "rename")) return "ph-arrows-left-right";
  return "ph-gear";
}

export interface ToolPills {
  pills: { name: string; count: number; icon: string }[];
  extraCount: number;
}

const OUTSIDE_PILLS = new Set(["compression", "memory", "todo", "task"]);
const PILLS_MAX = 4;

/** Grouped preview of a segment's tools: 4 pills at most (by frequency), the rest aggregated as "+N". */
export function getToolPillsFor(toolSteps: readonly ChatStep[] | null | undefined): ToolPills {
  const out: ToolPills = { pills: [], extraCount: 0 };
  if (!Array.isArray(toolSteps) || toolSteps.length === 0) return out;
  const order: string[] = [];
  const accounts = new Map<string, number>();
  for (const s of toolSteps) {
    if (!s || OUTSIDE_PILLS.has(s._kind || "")) continue;
    const name = s.name || "?";
    if (!accounts.has(name)) order.push(name);
    accounts.set(name, (accounts.get(name) ?? 0) + 1);
  }
  if (!order.length) return out;
  const tries = order
    .map((name, i) => ({ name, count: accounts.get(name) ?? 0, first: i }))
    .sort((a, b) => b.count - a.count || a.first - b.first);
  out.pills = tries
    .slice(0, PILLS_MAX)
    .map((p) => ({ name: p.name, count: p.count, icon: toolIconFor(p.name) }));
  out.extraCount = tries.slice(PILLS_MAX).reduce((a, t) => a + t.count, 0);
  return out;
}

/** Markdown narration flattened into one summary line (code, links, emphasis and headings removed). */
export function mdSnippet(t: unknown, max: number): string {
  let s = String(t || "");
  s = s.replace(/```[\s\S]*?(```|$)/g, " ");
  s = s.replace(/`([^`]*)`/g, "$1");
  s = s.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1");
  s = s.replace(/^#{1,6}\s+/gm, "");
  s = s.replace(/(\*{1,3}|_{1,3}|~~)([^*_~]+)\1/g, "$2");
  s = s.replace(/\s+/g, " ").trim();
  return s.length > max ? s.slice(0, max - 1).trimEnd() + "…" : s;
}

interface StyleCategory {
  bg: string;
  toggle: string;
}

// Classes written in full: the precompiled Tailwind sheet only reads literals.
const MCP_CAT_STYLES: Readonly<Record<string, StyleCategory>> = {
  blue: { bg: "bg-blue-50 text-blue-600", toggle: "peer-checked:bg-blue-600 peer-checked:border-blue-600" },
  sky: { bg: "bg-sky-50 text-sky-600", toggle: "peer-checked:bg-sky-600 peer-checked:border-sky-600" },
  cyan: { bg: "bg-cyan-50 text-cyan-600", toggle: "peer-checked:bg-cyan-600 peer-checked:border-cyan-600" },
  teal: { bg: "bg-teal-50 text-teal-600", toggle: "peer-checked:bg-teal-600 peer-checked:border-teal-600" },
  emerald: {
    bg: "bg-emerald-50 text-emerald-600",
    toggle: "peer-checked:bg-emerald-600 peer-checked:border-emerald-600",
  },
  green: {
    bg: "bg-green-50 text-green-600",
    toggle: "peer-checked:bg-green-600 peer-checked:border-green-600",
  },
  lime: { bg: "bg-lime-50 text-lime-600", toggle: "peer-checked:bg-lime-600 peer-checked:border-lime-600" },
  amber: {
    bg: "bg-amber-50 text-amber-600",
    toggle: "peer-checked:bg-amber-600 peer-checked:border-amber-600",
  },
  orange: {
    bg: "bg-orange-50 text-orange-600",
    toggle: "peer-checked:bg-orange-600 peer-checked:border-orange-600",
  },
  yellow: {
    bg: "bg-yellow-50 text-yellow-600",
    toggle: "peer-checked:bg-yellow-600 peer-checked:border-yellow-600",
  },
  red: { bg: "bg-red-100 text-red-600", toggle: "peer-checked:bg-red-600 peer-checked:border-red-600" },
  rose: { bg: "bg-rose-100 text-rose-600", toggle: "peer-checked:bg-rose-600 peer-checked:border-rose-600" },
  pink: { bg: "bg-pink-50 text-pink-600", toggle: "peer-checked:bg-pink-600 peer-checked:border-pink-600" },
  fuchsia: {
    bg: "bg-fuchsia-50 text-fuchsia-600",
    toggle: "peer-checked:bg-fuchsia-600 peer-checked:border-fuchsia-600",
  },
  purple: {
    bg: "bg-purple-50 text-purple-600",
    toggle: "peer-checked:bg-purple-600 peer-checked:border-purple-600",
  },
  violet: {
    bg: "bg-violet-50 text-violet-600",
    toggle: "peer-checked:bg-violet-600 peer-checked:border-violet-600",
  },
  indigo: {
    bg: "bg-indigo-50 text-indigo-600",
    toggle: "peer-checked:bg-indigo-600 peer-checked:border-indigo-600",
  },
};
const BLUE: StyleCategory = {
  bg: "bg-blue-50 text-blue-600",
  toggle: "peer-checked:bg-blue-600 peer-checked:border-blue-600",
};

function styleCategory(cat: { color?: unknown } | null | undefined): StyleCategory | null {
  const c = typeof cat?.color === "string" ? cat.color.toLowerCase() : "";
  return Object.prototype.hasOwnProperty.call(MCP_CAT_STYLES, c) ? (MCP_CAT_STYLES[c] ?? null) : null;
}

export function mcpCategoryBgClass(cat: { color?: unknown } | null | undefined): string {
  return styleCategory(cat)?.bg ?? "bg-slate-100 text-slate-600";
}

export function mcpCategoryToggleClass(cat: { color?: unknown } | null | undefined): string {
  return (styleCategory(cat) ?? BLUE).toggle;
}
