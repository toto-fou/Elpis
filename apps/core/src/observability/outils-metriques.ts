// SPDX-License-Identifier: MIT
/** apps/core/src/observability/outils-metriques.ts — `tool_call_metrics` table: one row per tool call, best effort, retention purge. */
import { safeSlice } from "@elpis/common";
import type { Executeur } from "@elpis/db";
import { getUser } from "@elpis/auth";

import type { LigneMetriqueOutil } from "../loop/ports";
import { storedFigure, storedLabel } from "./figures-schema";
import { journal } from "../journal";

const log = journal("tool_call_metrics");

interface AppelOutil {
  runId: string;
  userId: number;
  toolName: string;
  pipelineId?: number | null;
  nodeId?: string | null;
  memberId?: string | null;
  serverName?: string | null;
  status?: string;
  durationMs?: number;
  errorShort?: string | null;
  callId?: string | null;
  startedAt?: number | null;
  category?: string | null;
  exitCode?: number | null;
  cause?: string;
  errorCode?: string;
  argsBytes?: number | null;
  resultBytes?: number | null;
}

function present<T>(v: T | null | undefined): v is T {
  return v !== null && v !== undefined;
}

/** One call written: short error capped at 500, call id at 128, category, cause and code at 64; never throws. */
export async function recordToolCallMetric(x: Executeur, a: AppelOutil): Promise<void> {
  try {
    await x.run(
      "INSERT INTO tool_call_metrics(run_id, user_id, pipeline_id, node_id, member_id, " +
        "tool_name, server_name, status, duration_ms, error_short, ts, " +
        "call_id, started_at, category, exit_code, cause, error_code, args_bytes, result_bytes) " +
        "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      [
        a.runId,
        a.userId,
        a.pipelineId ?? null,
        a.nodeId ?? null,
        a.memberId ?? null,
        a.toolName,
        a.serverName ?? null,
        a.status ?? "success",
        Math.trunc(a.durationMs ?? 0),
        a.errorShort ? safeSlice(a.errorShort, 0, 500) : null,
        Date.now() / 1000,
        a.callId ? safeSlice(a.callId, 0, 128) : null,
        present(a.startedAt) ? a.startedAt : null,
        a.category ? safeSlice(a.category, 0, 64) : null,
        present(a.exitCode) ? Math.trunc(a.exitCode) : null,
        safeSlice(a.cause ?? "", 0, 64),
        safeSlice(a.errorCode ?? "", 0, 64),
        present(a.argsBytes) ? Math.trunc(a.argsBytes) : null,
        present(a.resultBytes) ? Math.trunc(a.resultBytes) : null,
      ],
    );
  } catch (e) {
    log.debug({ err: e }, "[tool_call_metrics] write failed (non-fatal)");
  }
}

/** Maintenance retention, `<= 0` disables; never throws. */
export async function purgeToolCallMetrics(x: Executeur, retentionDays = 90): Promise<number> {
  if (retentionDays <= 0) return 0;
  try {
    const r = await x.run("DELETE FROM tool_call_metrics WHERE ts < ?", [
      Date.now() / 1000 - retentionDays * 86400,
    ]);
    const count = r.changes || 0;
    if (count) log.info(`[maintenance] ${count} tool_call_metrics purged (>${retentionDays}d).`);
    return count;
  } catch (e) {
    log.debug({ err: e }, "[maintenance] purge_tool_call_metrics failed (non-fatal)");
    return 0;
  }
}

const uidParCompte = new Map<string, number>();

/** Tests: forgets the resolved accounts (another database). */
export function viderCacheComptesOutils(): void {
  uidParCompte.clear();
}

/** Account resolved by name (process cache), row written; unknown account: nothing. */
export async function enregistrerAppelOutil(x: Executeur, l: LigneMetriqueOutil): Promise<void> {
  try {
    let uid = uidParCompte.get(l.username);
    if (uid === undefined) {
      const ligne = await getUser(x, l.username);
      if (!ligne) return;
      const id = storedFigure(ligne.id, "user id");
      if (id === undefined) return;
      uid = Math.trunc(id);
      uidParCompte.set(l.username, uid);
    }
    await recordToolCallMetric(x, {
      runId: l.run_id,
      userId: uid,
      toolName: l.tool_name,
      status: l.status,
      durationMs: Math.trunc(l.duration_ms),
      errorShort: l.error_short,
      category: l.category,
      serverName: l.server_name ?? null,
      callId: storedLabel(l.call_id, "") || null,
      startedAt: l.started_at,
      exitCode: l.exit_code,
      cause: l.cause ?? "",
      errorCode: l.error_code ?? "",
      argsBytes: l.args_bytes,
      resultBytes: l.result_bytes,
    });
  } catch (e) {
    log.debug({ err: e }, "[tool_call_metrics] record failed (non-fatal)");
  }
}
