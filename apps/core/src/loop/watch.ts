// SPDX-License-Identifier: MIT
/** apps/core/src/loop/watch.ts — context/performance tracer (NDJSON per day and per process, `LLAMA_WATCH=1`) and offline report. */
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { bestEffort, estDict, fixedText, isErrno, warnThrottled, safeSlice } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { config } from "@elpis/config";

import {
  callArguments,
  callName,
  contentParts,
  isImageUrlPart,
  partText,
  resultId,
  textContent,
  toolCallsOf,
} from "../context/history-message";
import type { HistoryMessage } from "../context/history-message";
import type { ReportedTimings, ReportedUsage } from "../llm/usage";

const HEAD_CHARS = 160;
const PRUNE_MARKER = "chars omitted — tool history compaction";
const VISION_MARKER = "previous image elided";
const TRUTHY = new Set(["1", "true", "yes", "on"]);

function flag(name: string): boolean {
  return TRUTHY.has((process.env[name] ?? "").trim().toLowerCase());
}

function watchEnabled(): boolean {
  return flag("LLAMA_WATCH");
}

function watchDir(): string {
  return (process.env["LLAMA_WATCH_DIR"] ?? "").trim() || path.join(config.DATA_DIR, "traces", "llm-watch");
}

function day(): string {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
}

/** One NDJSON line (file of the day and of the process); a failure is logged. */
function writeRecord(record: Dict): void {
  try {
    const d = watchDir();
    mkdirSync(d, { recursive: true });
    appendFileSync(
      path.join(d, `watch-${day()}-${process.pid}.ndjson`),
      JSON.stringify(record) + "\n",
      "utf-8",
    );
  } catch (e) {
    warnThrottled("[watch] record write", e);
  }
}

/** Summary of ONE message of the assembled prompt (size, markers, excerpt). */
function msgEntry(i: number, m: HistoryMessage): Dict {
  const role = m["role"];
  const text = textContent(m);
  const parts = contentParts(m);
  const e: Dict = { i, role };
  const full = flag("LLAMA_WATCH_FULL");
  if (text !== null) {
    e["chars"] = text.length;
    if (role === "tool") {
      const id = resultId(m);
      if (id !== null) e["tcid"] = id;
      if (text.includes(PRUNE_MARKER)) e["pruned"] = true;
    }
    if (full) e["content"] = text;
    else if (text) e["head"] = safeSlice(text, 0, HEAD_CHARS);
  } else if (parts !== null) {
    const txt = parts.map((p) => partText(p) ?? "").join("");
    e["chars"] = txt.length;
    e["imgs"] = parts.filter(isImageUrlPart).length;
    if (parts.some((p) => partText(p)?.includes(VISION_MARKER))) e["vision_pruned"] = true;
    if (full) e["content"] = txt;
    else if (txt) e["head"] = safeSlice(txt, 0, HEAD_CHARS);
  }
  const calls = toolCallsOf(m);
  if (Array.isArray(calls))
    e["tool_calls"] = calls.filter(estDict).map((tc) => {
      const args = callArguments(tc);
      return {
        name: callName(tc),
        args_chars: typeof args === "string" ? args.length : args === null ? 0 : JSON.stringify(args).length,
      };
    });
  return e;
}

interface WatchedCall {
  chatId: string | null;
  path: string;
  iteration: number | null;
  model: string | null;
  messages: readonly unknown[] | null;
  toolsPayload: readonly unknown[] | null;
  usage: ReportedUsage;
  timings: ReportedTimings;
  fit?: Dict | null;
  extra?: Dict | null;
}

const timingEntries = (t: ReportedTimings): [string, number | undefined][] => [
  ["prompt_n", t.promptN],
  ["prompt_ms", t.promptMs],
  ["predicted_n", t.predictedN],
  ["predicted_ms", t.predictedMs],
  ["cache_n", t.cacheN],
];

/** Record of ONE LLM call (view sent + actual server measure), without timestamp. */
export function recordLlmCall(a: WatchedCall): Dict {
  const { usage, timings } = a;
  const rec: Dict = {
    kind: "llm_call",
    chat: a.chatId || "",
    path: a.path,
    iter: a.iteration,
    model: a.model || "",
  };
  if (a.messages && a.messages.length) {
    const entries = a.messages.flatMap((m, i) => (estDict(m) ? [msgEntry(i, m)] : []));
    rec["n_msgs"] = entries.length;
    rec["total_chars"] = entries.reduce((n, e) => n + num(e["chars"]), 0);
    rec["head_chars"] = entries.find((e) => e["role"] === "system")?.["chars"] ?? 0;
    rec["msgs"] = entries;
  }
  if (a.toolsPayload && a.toolsPayload.length) {
    const chars = bestEffort("[watch] tools payload size", () => JSON.stringify(a.toolsPayload ?? []).length);
    rec["tools"] = chars === undefined ? { n: a.toolsPayload.length } : { n: a.toolsPayload.length, chars };
  }
  const pt = usage.prompt;
  rec["usage"] = { prompt_tokens: pt, completion_tokens: usage.completion };
  rec["timings"] = Object.fromEntries(timingEntries(timings).filter(([, v]) => v !== undefined));
  if (pt > 0 && timings.promptN !== undefined) {
    const reused = Math.max(0, pt - timings.promptN);
    rec["kv"] = { reused, ratio: Number(fixedText(reused / pt, 4)) };
  }
  if (a.fit && Object.keys(a.fit).length) rec["fit"] = a.fit;
  if (a.extra && Object.keys(a.extra).length) rec["extra"] = a.extra;
  return rec;
}

/** Logs ONE LLM call; no-op when `LLAMA_WATCH` is off. */
export function watchLlmCall(a: WatchedCall): void {
  if (!watchEnabled()) return;
  bestEffort("[watch] LLM call record", () => {
    const { kind, ...rest } = recordLlmCall(a);
    writeRecord({ kind, ts: Number(fixedText(Date.now() / 1000, 3)), ...rest });
  });
}

/** Logs ONE tool execution (sizes, duration, status). */
export function watchToolCall(t: {
  chatId: string | null;
  iteration: number | null;
  tool: string;
  argsChars: number;
  resultChars: number;
  durationMs: number;
  status: string;
}): void {
  if (!watchEnabled()) return;
  writeRecord({
    kind: "tool",
    ts: Number(fixedText(Date.now() / 1000, 3)),
    chat: t.chatId || "",
    iter: t.iteration,
    tool: t.tool,
    args_chars: Math.trunc(t.argsChars),
    result_chars: Math.trunc(t.resultChars),
    ms: Math.trunc(t.durationMs),
    status: t.status,
  });
}

function fmtK(n: number): string {
  return Math.abs(n) >= 1000 ? `${fixedText(n / 1000, 1)}k` : String(Math.trunc(n));
}

function load(paths: readonly string[]): Dict[] {
  const out: Dict[] = [];
  for (const p of paths) {
    let content: string;
    try {
      content = readFileSync(p, "utf-8");
    } catch (e) {
      if (!isErrno(e, "ENOENT")) warnThrottled("[watch] file read", e);
      continue;
    }
    for (const raw of content.split("\n")) {
      const line = raw.trim();
      if (!line) continue;
      try {
        const r: unknown = JSON.parse(line);
        if (estDict(r)) out.push(r);
      } catch (e) {
        if (!(e instanceof SyntaxError)) throw e;
      }
    }
  }
  return out.sort((a, b) => Number(a["ts"] ?? 0) - Number(b["ts"] ?? 0));
}

const field = (r: Dict, k: string): Dict => (estDict(r[k]) ? r[k] : {});
/** A number of a trace line; anything else is 0. */
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const text = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : fallback);

/** Summary of the traces per chat: volume, KV cache efficiency, worst iterations, heavy messages and tools. */
export function report(paths: readonly string[]): string {
  const recs = load(paths);
  if (!recs.length) return "no record (empty files or LLAMA_WATCH inactive)";
  const calls = recs.filter((r) => r["kind"] === "llm_call");
  const tools = recs.filter((r) => r["kind"] === "tool");
  const lines: string[] = [];
  const chats = [...new Set(recs.map((r) => text(r["chat"])))].sort();
  for (const chat of chats) {
    const cc = calls.filter((r) => r["chat"] === chat);
    const ct = tools.filter((r) => r["chat"] === chat);
    if (!cc.length && !ct.length) continue;
    lines.push(`── chat ${chat || "(no id)"} — ${cc.length} LLM call(s), ${ct.length} tool(s)`);
    if (cc.length) {
      const pt = cc.reduce((n, r) => n + num(field(r, "usage")["prompt_tokens"]), 0);
      const gen = cc.reduce((n, r) => n + num(field(r, "usage")["completion_tokens"]), 0);
      const pn = cc.reduce((n, r) => n + Math.trunc(num(field(r, "timings")["prompt_n"])), 0);
      const pms = cc.reduce((n, r) => n + num(field(r, "timings")["prompt_ms"]), 0);
      const reused = cc.reduce((n, r) => n + num(field(r, "kv")["reused"]), 0);
      lines.push(
        `   tokens submitted Σ=${fmtK(pt)}  generated Σ=${fmtK(gen)}  re-prefilled Σ=${fmtK(pn)}  ` +
          `prefill Σ=${fixedText(pms / 1000, 1)}s`,
      );
      if (pt)
        lines.push(`   KV cache: reused ${fmtK(reused)}/${fmtK(pt)} (${fixedText((100 * reused) / pt, 0)}%)`);
      const worst = cc
        .filter((r) => Object.keys(field(r, "kv")).length)
        .map((r, i) => [r, i] as const)
        .sort(([a, i], [b, j]) => num(field(a, "kv")["ratio"]) - num(field(b, "kv")["ratio"]) || i - j)
        .slice(0, 3)
        .map(([r]) => r);
      for (const r of worst)
        lines.push(
          `   worst ratio: iter=${String(r["iter"] ?? null)} ratio=${fixedText(100 * num(field(r, "kv")["ratio"]), 0)}% ` +
            `(prompt=${fmtK(num(field(r, "usage")["prompt_tokens"]))}, re-prefilled=${fmtK(Math.trunc(num(field(r, "timings")["prompt_n"])))})`,
        );
      const last = cc[cc.length - 1]!;
      const msgs = Array.isArray(last["msgs"]) ? (last["msgs"] as Dict[]) : [];
      if (msgs.length) {
        const heaviest = msgs
          .map((e, i) => [e, i] as const)
          .sort(([a, i], [b, j]) => num(b["chars"]) - num(a["chars"]) || i - j)
          .slice(0, 5)
          .map(([e]) => e);
        lines.push(
          "   heaviest messages (last call): " +
            `${heaviest
              .map(
                (e) =>
                  `#${String(e["i"])} ${text(e["role"], "null")}${e["pruned"] ? "(pruned)" : ""} ${fmtK(num(e["chars"]))}c`,
              )
              .join(", ")}`,
        );
        lines.push(
          `   system head: ${fmtK(num(last["head_chars"]))}c; total: ${fmtK(num(last["total_chars"]))}c; ` +
            `tools payload: ${fmtK(num(field(last, "tools")["chars"]))}c`,
        );
      }
    }
    if (ct.length) {
      const byTool = new Map<string, { n: number; out: number; max: number; ms: number; err: number }>();
      for (const t of ct) {
        const name = text(t["tool"], "?");
        const a = byTool.get(name) ?? { n: 0, out: 0, max: 0, ms: 0, err: 0 };
        a.n += 1;
        a.out += num(t["result_chars"]);
        a.max = Math.max(a.max, num(t["result_chars"]));
        a.ms += num(t["ms"]);
        a.err += t["status"] === "error" ? 1 : 0;
        byTool.set(name, a);
      }
      lines.push(
        "   tools: " +
          `${[...byTool.entries()]
            .map((x, i) => [x, i] as const)
            .sort(([[, a], i], [[, b], j]) => b.out - a.out || i - j)
            .map(
              ([[name, a]]) =>
                `${name}×${a.n} (Σ${fmtK(a.out)}c, max ${fmtK(a.max)}c, Σ${fixedText(a.ms / 1000, 1)}s${a.err ? `, err ${a.err}` : ""})`,
            )
            .join(" · ")}`,
      );
    }
  }
  return lines.join("\n");
}
