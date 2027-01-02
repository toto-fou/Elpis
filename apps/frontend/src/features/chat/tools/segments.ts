// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/tools/segments.ts — text/tool segments of an assistant message (ported from `chat/_tool_segments.js`): rebuilt from the persisted `tool_history`, labels shared between live and reload. */
import { restaurerMarqueursTour } from "@elpis/common/marqueurs-tour";
import type { MetaOutils } from "@elpis/contracts";

import type { ToolStep } from "./types.ts";
import { log } from "../../../platform/log";
import { isObject } from "../../../utils/json-read";
import type { JsonObject } from "../../../utils/json-read";

interface ShellFields {
  shellRc: number | null;
  shellMs: number;
  shellOut?: string;
}

interface RebuiltStep extends ToolStep {
  args: JsonObject | null;
  result: string | null;
  status: string;
  seg: number;
  round: number;
  thinking: string;
  thinkingOpen: boolean;
}

interface RebuiltSegments {
  segTexts: string[];
  toolSteps: RebuiltStep[];
}

interface OptionsSegments {
  prevHistory?: unknown;
  finalContent?: unknown;
  delta?: boolean;
  /** Validated `tool_meta` of the message: duration, reasoning and stop of each step. */
  meta?: MetaOutils | null;
}

/** Excerpt of a result kept on reload; the full length is reported. */
export const RELOAD_RESULT_MAX = 2000;

/** Tool result in error: `{"error": …}` alone or wrapped in `{"ok": false, …}`, which a result cut at its end still starts with. */
export function resultIsError(result: unknown): boolean {
  if (!result || typeof result !== "string") return false;
  try {
    const p: unknown = JSON.parse(result);
    if (!isObject(p)) return false;
    if ("ok" in p && p["ok"] === false) return true;
    return "error" in p && Object.keys(p).length === 1;
  } catch (err) {
    log.debug("[chat] result is not JSON", err);
    return /^\{\s*"ok"\s*:\s*false\b/u.test(result);
  }
}

/** Console fields of an `execute_shell` read from its JSON result (null outside the expected shape or in the background). */
export function shellFieldsFromResult(resStr: unknown): ShellFields | null {
  if (!resStr || typeof resStr !== "string") return null;
  try {
    const pr: unknown = JSON.parse(resStr);
    if (!isObject(pr) || pr["background"]) return null;
    const stdout = pr["stdout"];
    if (typeof stdout !== "string") return null;
    const stderr = typeof pr["stderr"] === "string" ? pr["stderr"] : "";
    const full = stdout + (stderr ? (stdout ? "\n" : "") + stderr : "");
    const out: ShellFields = {
      shellRc: typeof pr["returncode"] === "number" ? pr["returncode"] : null,
      shellMs: Number(pr["duration_ms"]) || 0,
    };
    if (full) out.shellOut = full.length > 65536 ? full.slice(-65536) : full;
    return out;
  } catch (err) {
    log.debug("[chat] result is not JSON", err);
    return null;
  }
}

function stepKind(name: string, args: JsonObject | null): string | undefined {
  if (name === "task") return "task";
  if (name === "todowrite") return "todo";
  if (name === "memory") {
    const a = args ? String(args["action"] || "").toLowerCase() : "";
    if (a === "add" || a === "replace" || a === "remove" || a === "rewrite") return "memory";
  }
  return undefined;
}

function signature(e: unknown): string {
  if (!isObject(e)) return "";
  if (e["role"] === "tool") return "t:" + String(e["tool_call_id"] || "");
  const calls = e["tool_calls"];
  if (e["role"] === "assistant" && Array.isArray(calls) && calls.length) {
    const tc: unknown = calls[calls.length - 1];
    return "a:" + String((isObject(tc) && tc["id"]) || "");
  }
  const c = e["content"];
  return String(e["role"] || "") + ":" + String(c == null ? "" : c).slice(0, 60);
}

function afterLastUser(h: readonly unknown[]): number {
  for (let i = h.length - 1; i >= 0; i--) {
    const e = h[i];
    if (isObject(e) && e["role"] === "user") return i + 1;
  }
  return 0;
}

function turnStart(h: readonly unknown[], prev: readonly unknown[] | null): number {
  if (!prev) return afterLastUser(h);
  if (h.length <= prev.length) return afterLastUser(h);
  const wanted = signature(prev[prev.length - 1]);
  if (signature(h[prev.length - 1]) === wanted) return prev.length;
  for (let j = h.length - 1; j >= 0; j--) if (signature(h[j]) === wanted) return j + 1;
  return afterLastUser(h);
}

function applyMeta(step: RebuiltStep, m: MetaOutils["steps"][string] | undefined): void {
  if (!m) return;
  if (typeof m.ms === "number") step.durationMs = m.ms;
  if (m.think) step.thinking = m.think;
  if (typeof m.think_ms === "number") step.thinkingMs = m.think_ms;
  if (m.state === "stopped") step.status = "stopped";
}

/** Interleaved view of a reloaded message; null if nothing displayable. */
export function parseToolHistorySegments(
  toolHistory: unknown,
  opts: OptionsSegments = {},
): RebuiltSegments | null {
  if (!Array.isArray(toolHistory) || !toolHistory.length) return null;
  const h = toolHistory as readonly unknown[];
  const prev =
    Array.isArray(opts.prevHistory) && opts.prevHistory.length
      ? (opts.prevHistory as readonly unknown[])
      : null;
  const finalContent = typeof opts.finalContent === "string" ? opts.finalContent : "";
  const start = opts.delta ? 0 : turnStart(h, prev);

  const segTexts: string[] = [];
  const toolSteps: RebuiltStep[] = [];
  const byId: Record<string, RebuiltStep> = Object.create(null) as Record<string, RebuiltStep>;
  let turnTools = false;
  let nRound = -1;

  for (let i = start; i < h.length; i++) {
    const e = h[i];
    if (!isObject(e) || e["role"] === "user") continue;
    if (e["role"] === "tool") {
      const id = e["tool_call_id"];
      const st = typeof id === "string" && id ? byId[id] : undefined;
      if (st) {
        const c = e["content"];
        const resStr = restaurerMarqueursTour(typeof c === "string" ? c : c == null ? "" : JSON.stringify(c));
        st._is_error = resultIsError(resStr);
        // The task list is read from its result: never cut.
        const max = st.name === "todowrite" ? Infinity : RELOAD_RESULT_MAX;
        st.result = resStr.slice(0, max);
        if (resStr.length > max) st.resultLength = resStr.length;
        if (st.name === "execute_shell") {
          const shf = shellFieldsFromResult(resStr);
          if (shf) {
            st.shellDone = true;
            st.shellRc = shf.shellRc;
            st.shellMs = shf.shellMs;
            if (shf.shellOut != null) st.shellOut = shf.shellOut;
          }
        }
      }
      continue;
    }
    if (e["role"] !== "assistant") continue;
    const raw = e["tool_calls"];
    const calls = Array.isArray(raw) && raw.length ? (raw as readonly unknown[]) : null;
    const txt = typeof e["content"] === "string" ? e["content"].trim() : "";
    if (!calls) {
      if (txt && turnTools) segTexts.push(txt);
      continue;
    }
    turnTools = true;
    nRound++;
    if (txt) segTexts.push(txt);
    else if (!segTexts.length) segTexts.push("");
    const seg = segTexts.length - 1;
    for (const call of calls) {
      const a = isObject(call) ? call : {};
      const fn = isObject(a["function"]) ? a["function"] : {};
      const name = String(fn["name"] || "?");
      let args: JsonObject | null = null;
      const fa = fn["arguments"];
      if (typeof fa === "string" && fa) {
        try {
          const p: unknown = JSON.parse(fa);
          args = isObject(p) ? p : null;
        } catch {
          args = null;
        }
      } else if (isObject(fa)) args = fa;
      const step: RebuiltStep = {
        name,
        args,
        result: null,
        status: "done",
        seg,
        round: nRound,
        thinking: "",
        thinkingOpen: false,
      };
      const kind = stepKind(name, args);
      if (kind) step._kind = kind;
      toolSteps.push(step);
      if (typeof a["id"] === "string" && a["id"]) {
        byId[a["id"]] = step;
        step.callId = a["id"];
        applyMeta(step, opts.meta?.steps[a["id"]]);
      }
    }
  }

  if (segTexts.length) {
    const last = segTexts.length - 1;
    const text = segTexts[last];
    const hasSteps = toolSteps.some((s) => s.seg === last);
    if (text && !hasSteps) {
      const fc = finalContent.trim();
      if (fc && (fc === text || fc.indexOf(text) === 0)) segTexts.pop();
    }
  }
  if (!toolSteps.length) return null;
  return { segTexts, toolSteps };
}

export const toolSegments = Object.freeze({
  parseToolHistorySegments,
  resultIsError,
  shellFieldsFromResult,
});
