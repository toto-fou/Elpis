// SPDX-License-Identifier: MIT
/** apps/core/src/observability/usage-registre.ts — LLM usage registry, one row per turn: best-effort write, purge. */
import { fixedText, safeSlice } from "@elpis/common";
import type { Executeur } from "@elpis/db";

import { journal } from "../journal";
import { storedCount, storedFigure } from "./figures-schema";

const log = journal("usage");

/** A count of tokens, turns or milliseconds: the stored or reported figure's integer part, 0 when it is absent, unreadable or negative. */
export function entierPositif(v: unknown): number {
  return Math.max(0, storedCount(v, "usage count"));
}

/** Shares of a use: input = cache + rest (tools included), output = thinking + answer, cache in % of the input. */
export function tokenBreakdown(
  inputTokens: unknown = 0,
  outputTokens: unknown = 0,
  o: {
    cacheReadTokens?: unknown;
    cacheCreationTokens?: unknown;
    thinkingTokens?: unknown;
    toolTokens?: unknown;
  } = {},
) {
  const input = entierPositif(inputTokens);
  const output = entierPositif(outputTokens);
  const cache = Math.min(entierPositif(o.cacheReadTokens ?? 0), input);
  const thinking = Math.min(entierPositif(o.thinkingTokens ?? 0), output);
  return {
    input,
    cache,
    input_new: input - cache,
    cache_creation: entierPositif(o.cacheCreationTokens ?? 0),
    tools: Math.min(entierPositif(o.toolTokens ?? 0), input),
    output,
    thinking,
    response: output - thinking,
    cache_pct: input ? Number(fixedText((100.0 * cache) / input, 1)) : 0,
  };
}

export interface LigneUsage {
  userId?: number | null;
  source?: string | null;
  originId?: string | null;
  parentId?: string | null;
  model?: string | null;
  connector?: string | null;
  path?: string | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  submittedTokens?: number | null;
  thinkingTokens?: number | null;
  toolTokens?: number | null;
  cacheReadTokens?: number | null;
  cacheCreationTokens?: number | null;
  durationMs?: number | null;
  iterations?: number | null;
  status?: string | null;
  errorKind?: string | null;
  ts?: number | null;
  runId?: string | null;
  /** Requests to the engine whose cache it reported, and those with a part of their input from it. */
  cacheReportedCalls?: number | null;
  cacheHitCalls?: number | null;
}

/** Writes a turn, unless it has neither token nor error; `false` instead of throwing. */
export async function recordUsage(x: Executeur, l: LigneUsage): Promise<boolean> {
  const inT = entierPositif(l.inputTokens ?? 0);
  const outT = entierPositif(l.outputTokens ?? 0);
  const thinkT = outT
    ? Math.min(entierPositif(l.thinkingTokens ?? 0), outT)
    : entierPositif(l.thinkingTokens ?? 0);
  const st = (l.status || "ok").trim() || "ok";
  if (inT === 0 && outT === 0 && st === "ok") return false;
  const id = storedFigure(l.userId, "user id");
  const uid = id === undefined ? null : Math.trunc(id);
  try {
    await x.run(
      "INSERT INTO usage_events(ts, user_id, source, origin_id, parent_id, model, connector, path, " +
        "input_tokens, output_tokens, submitted_tokens, thinking_tokens, cache_read_tokens, " +
        "cache_creation_tokens, duration_ms, iterations, status, error_kind, run_id, tool_tokens, " +
        "cache_reported_calls, cache_hit_calls) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      [
        l.ts ?? Date.now() / 1000,
        uid,
        (l.source || "unknown").trim() || "unknown",
        l.originId || "",
        l.parentId || "",
        l.model || "",
        l.connector || "",
        l.path || "",
        inT,
        outT,
        entierPositif(l.submittedTokens ?? 0),
        thinkT,
        entierPositif(l.cacheReadTokens ?? 0),
        entierPositif(l.cacheCreationTokens ?? 0),
        entierPositif(l.durationMs ?? 0),
        entierPositif(l.iterations ?? 0),
        st,
        safeSlice(l.errorKind ?? "", 0, 120),
        safeSlice(l.runId ?? "", 0, 191),
        Math.min(entierPositif(l.toolTokens ?? 0), inT),
        entierPositif(l.cacheReportedCalls ?? 0),
        Math.min(entierPositif(l.cacheHitCalls ?? 0), entierPositif(l.cacheReportedCalls ?? 0)),
      ],
    );
    return true;
  } catch (e) {
    log.debug({ err: e }, "[usage] record_usage failed (non-fatal)");
    return false;
  }
}

/** Retention of the upkeep, `<= 0` disables it; never throws. */
export async function purgeUsageEvents(x: Executeur, retentionDays = 90): Promise<number> {
  if (retentionDays <= 0) return 0;
  try {
    const limit = Date.now() / 1000 - retentionDays * 86400;
    const n = (await x.run("DELETE FROM usage_events WHERE ts <= ?", [limit])).changes || 0;
    if (n) log.info(`[maintenance] ${n} usage_events purged (>${retentionDays}d).`);
    return n;
  } catch (e) {
    log.debug({ err: e }, "[maintenance] purge_usage_events failed (non-fatal)");
    return 0;
  }
}
