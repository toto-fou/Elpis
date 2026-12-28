// SPDX-License-Identifier: MIT
/** apps/core/src/loop/watch.ts — context/performance tracer (NDJSON per day and per process, `LLAMA_WATCH=1`). */
import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";

import { bestEffort, estDict, fixedText, warnThrottled, safeSlice } from "@elpis/common";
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
} from "../llm/history-message";
import type { HistoryMessage } from "../llm/history-message";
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
    rec["total_chars"] = entries.reduce((n, e) => n + Number(e["chars"] ?? 0), 0);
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
