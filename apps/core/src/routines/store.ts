// SPDX-License-Identifier: MIT
/** apps/core/src/routines/store.ts — scheduled routines and the log of their runs: owner-scoped CRUD, atomic admission, terminal transitions, retention, webhook dedup, webhook secret encrypted by the vault. */
import { estDict, nowSeconds, safeSlice } from "@elpis/common";
import type { Dict } from "@elpis/common";
import type { RoutineRunReason } from "@elpis/contracts";
import { aadWebhookRoutine, castInt, hasTable } from "@elpis/db";
import type { Base, Executeur, Valeur } from "@elpis/db";
import {
  chiffrerSecret,
  CleCoffreIndisponible,
  dechiffrerSecret,
  SecretIndechiffrable,
} from "@elpis/security";

import { journal } from "../journal";
import { cleDeChiffrement } from "../secrets/stockage";
import {
  normKeep,
  normNotifyOn,
  readCount,
  readEach,
  readKeepRow,
  readLastRun,
  readRoutine,
  readRun,
  readRunningCount,
  sanitizeRunFiles,
  sanitizeSkills,
  wholeCount,
} from "./rows-schema";
import type { LastRun, Routine, RoutineRun } from "./rows-schema";

const log = journal("routines");

/** Secret fields (and vault reference) never persisted in a routine's MCP snapshot: resolved again at run time. */
export const MCP_SECRET_KEYS: readonly string[] = [
  "auth",
  "authorization",
  "headers",
  "token",
  "api_key",
  "apikey",
  "password",
  "secret",
  "basic_auth",
  "bearer",
  "auth_secret",
  "auth_enc",
  "key_scheme",
  "headers_enc",
  "env",
  "env_enc",
  "extra_scheme",
  "secret_id",
  "secret_error",
];
const SECRETS = new Set(MCP_SECRET_KEYS);

/** Seconds without a heartbeat after which the process of a run is lost. */
export const ORPHAN_STALE_AFTER_S = 300.0;

/** `title` of a run-end notification: the routine's name, around which the interface writes the sentence of its kind. */
export function notificationSubject(name: string | null | undefined, routineId: number): string {
  return (name || "").trim() || `#${routineId}`;
}

/** Shape of the MCP servers kept (type, url, categories…), secrets removed. */
export function stripMcpSecrets(servers: unknown): Dict[] {
  const out: Dict[] = [];
  if (!Array.isArray(servers)) return out;
  for (const s of servers) {
    if (!estDict(s)) continue;
    out.push(Object.fromEntries(Object.entries(s).filter(([k]) => !SECRETS.has(k))));
  }
  return out;
}

export async function purgeWebhookDeliveries(base: Base, ttlS = 86400.0): Promise<number> {
  try {
    const n = (
      await base.run("DELETE FROM editor_webhook_deliveries WHERE received_at < ?", [nowSeconds() - ttlS])
    ).changes;
    if (n) log.info(`[maintenance] ${n} webhook delivery(ies) purged.`);
    return n;
  } catch (e) {
    log.debug({ err: e }, "[maintenance] purge_webhook_deliveries failed (non-fatal)");
    return 0;
  }
}

/** Runs finished more than `retentionDays` days ago; a `running` run is never touched; `<= 0`: nothing. */
export async function purgeRoutineRuns(base: Base, retentionDays = 180): Promise<number> {
  if (retentionDays <= 0) return 0;
  try {
    const n = (
      await base.run("DELETE FROM editor_routine_runs WHERE started_at < ? AND status != 'running'", [
        nowSeconds() - retentionDays * 86400,
      ])
    ).changes;
    if (n) log.info(`[maintenance] ${n} editor_routine_runs purged (>${retentionDays}d).`);
    return n;
  } catch (e) {
    log.debug({ err: e }, "[maintenance] purge_routine_runs failed (non-fatal)");
    return 0;
  }
}

export interface RoutineFields {
  name: string;
  cron_expr: string;
  model: string | null;
  system_prompt: string;
  task_prompt: string;
  connector_id?: number | null;
  mcp_servers: unknown;
  skills?: unknown;
  thinking_mode?: boolean;
  enabled?: boolean;
  trigger_after_id?: number | null;
  trigger_after_on?: string;
  agents_enabled?: boolean;
  runs_keep?: unknown;
  notify_on?: unknown;
  notify_keep?: unknown;
}

export async function createRoutine(base: Base, ownerUserId: number, c: RoutineFields): Promise<number> {
  const t = nowSeconds();
  const on = c.trigger_after_on ?? "ok";
  return base.transaction((tx) =>
    tx.insertId(
      "INSERT INTO editor_routines(owner_user_id, name, cron_expr, model, " +
        "connector_id, system_prompt, task_prompt, mcp_snapshot, skills, " +
        "thinking_mode, enabled, created_at, updated_at, trigger_after_id, " +
        "trigger_after_on, agents_enabled, runs_keep, notify_on, notify_keep) " +
        "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      [
        ownerUserId,
        c.name,
        c.cron_expr,
        c.model || null,
        c.connector_id || null,
        c.system_prompt || "",
        c.task_prompt || "",
        JSON.stringify(stripMcpSecrets(c.mcp_servers)),
        JSON.stringify(sanitizeSkills(c.skills ?? null)),
        c.thinking_mode ? 1 : 0,
        (c.enabled ?? true) ? 1 : 0,
        t,
        t,
        c.trigger_after_id || null,
        ["ok", "error", "always"].includes(on) ? on : "ok",
        c.agents_enabled ? 1 : 0,
        normKeep(c.runs_keep ?? 0),
        normNotifyOn(c.notify_on ?? "all"),
        normKeep(c.notify_keep ?? 0),
      ],
    ),
  );
}

/** Routine of the list: its latest run and the number of runs in progress and waiting come with it. */
interface ListedRoutine extends Routine {
  last_run: LastRun | null;
  running_count: number;
  waiting_count: number;
}

/** Routines of the account (`null`: every account, for the console), newest first, with the state of their last run and the number of runs in progress and waiting (aggregate queries). */
export async function listRoutines(x: Executeur, ownerUserId: number | null): Promise<ListedRoutine[]> {
  const owner = ownerUserId === null ? "" : "owner_user_id=? AND ";
  const params = ownerUserId === null ? [] : [ownerUserId];
  const rows = readEach(
    await x.all(
      `SELECT * FROM editor_routines${ownerUserId === null ? "" : " WHERE owner_user_id=?"} ORDER BY created_at DESC`,
      params,
    ),
    readRoutine,
  );
  if (!rows.length) return [];
  const latest = new Map<number, LastRun>();
  for (const d of readEach(
    await x.all(
      "SELECT routine_id, status, started_at, ended_at, duration_ms " +
        `FROM editor_routine_runs r WHERE ${owner}id=(` +
        "  SELECT id FROM editor_routine_runs " +
        "  WHERE routine_id=r.routine_id AND owner_user_id=r.owner_user_id " +
        "  ORDER BY started_at DESC, id DESC LIMIT 1)",
      params,
    ),
    readLastRun,
  ))
    latest.set(d.routine_id, d);
  const counts = async (status: "running" | "waiting"): Promise<Map<number, number>> => {
    const m = new Map<number, number>();
    for (const rr of readEach(
      await x.all(
        "SELECT routine_id, COUNT(*) AS n FROM editor_routine_runs " +
          `WHERE ${owner}status=? GROUP BY routine_id`,
        [...params, status],
      ),
      readRunningCount,
    ))
      m.set(rr.routine_id, rr.n);
    return m;
  };
  const running = await counts("running");
  const waiting = await counts("waiting");
  return rows.map((r) => ({
    ...r,
    last_run: latest.get(r.id) ?? null,
    running_count: running.get(r.id) ?? 0,
    waiting_count: waiting.get(r.id) ?? 0,
  }));
}

/** Owner-scoped: the routine is returned only to its owner. */
export async function getRoutine(
  x: Executeur,
  routineId: number,
  ownerUserId: number,
): Promise<Routine | null> {
  const row = await x.get("SELECT * FROM editor_routines WHERE id=? AND owner_user_id=?", [
    routineId,
    ownerUserId,
  ]);
  return row ? readRoutine(row) : null;
}

/** By id alone: reserved to the executor and webhook delivery, never to an account route. */
export async function getRoutineInternal(x: Executeur, routineId: number): Promise<Routine | null> {
  const row = await x.get("SELECT * FROM editor_routines WHERE id=?", [routineId]);
  return row ? readRoutine(row) : null;
}

const UPDATABLE = [
  "name",
  "cron_expr",
  "model",
  "connector_id",
  "system_prompt",
  "task_prompt",
  "mcp_snapshot",
  "skills",
  "thinking_mode",
  "enabled",
  "trigger_after_id",
  "trigger_after_on",
  "agents_enabled",
  "runs_keep",
  "notify_on",
  "notify_keep",
] as const;

/** Fields where `null` is a value to write (NULL), not "unchanged". */
const NULLABLE = new Set(["model", "connector_id", "trigger_after_id"]);
const BOOLEAN_FIELDS = new Set(["thinking_mode", "enabled", "agents_enabled"]);

/** Owner-scoped UPDATE (absent key = unchanged); a rename rewrites the recap titles; true if the routine exists and was touched. */
export async function updateRoutine(
  base: Base,
  routineId: number,
  ownerUserId: number,
  fields: Readonly<Record<string, unknown>>,
): Promise<boolean> {
  const f: Record<string, unknown> = { ...fields };
  if (Object.hasOwn(f, "mcp_servers")) {
    f["mcp_snapshot"] = JSON.stringify(stripMcpSecrets(f["mcp_servers"]));
    delete f["mcp_servers"];
  }
  if (Object.hasOwn(f, "skills")) f["skills"] = JSON.stringify(sanitizeSkills(f["skills"]));
  for (const k of ["runs_keep", "notify_keep"]) if (Object.hasOwn(f, k)) f[k] = normKeep(f[k]);
  if (Object.hasOwn(f, "notify_on")) f["notify_on"] = normNotifyOn(f["notify_on"]);
  const sets: string[] = [];
  const params: Valeur[] = [];
  for (const k of UPDATABLE) {
    if (!Object.hasOwn(f, k)) continue;
    const raw = f[k];
    if ((raw === null || raw === undefined) && !NULLABLE.has(k)) continue;
    sets.push(`${k}=?`);
    if (BOOLEAN_FIELDS.has(k) && typeof raw !== "boolean") throw new TypeError(`${k} must be a boolean`);
    params.push(typeof raw === "boolean" ? (raw ? 1 : 0) : ((raw ?? null) as Valeur));
  }
  const rid = routineId;
  const uid = ownerUserId;
  if (!sets.length)
    return (
      (await base.get("SELECT 1 AS un FROM editor_routines WHERE id=? AND owner_user_id=?", [rid, uid])) !==
      undefined
    );
  sets.push("updated_at=?");
  params.push(nowSeconds(), rid, uid);
  return base.transaction(async (tx) => {
    const touched =
      (await tx.run(`UPDATE editor_routines SET ${sets.join(", ")} WHERE id=? AND owner_user_id=?`, params))
        .changes > 0;
    if (touched && Object.hasOwn(f, "name") && (await hasTable(tx, "notifications")))
      await tx.run(
        "UPDATE notifications SET title=? WHERE owner_user_id=? AND ref_type='routine' AND ref_id=? AND kind IN ('routine_done','routine_failed')",
        [notificationSubject(f["name"] as string | null, rid), uid, rid],
      );
    return touched;
  });
}

/** Webhook trigger (owner-scoped); an `undefined` field stays unchanged; the secret is encrypted by the vault key (`secret_key_unavailable` refusal without a key); false if nothing to write or routine absent. */
export async function setRoutineWebhook(
  base: Base,
  routineId: number,
  ownerUserId: number,
  o: { enabled?: boolean; secret?: string; filter?: Dict },
): Promise<boolean> {
  const sets: string[] = [];
  const params: Valeur[] = [];
  if (o.enabled !== undefined) {
    sets.push("webhook_enabled=?");
    params.push(o.enabled ? 1 : 0);
  }
  if (o.secret !== undefined) {
    sets.push("webhook_secret_enc=?", "webhook_secret=NULL");
    params.push(chiffrerSecret(o.secret, aadWebhookRoutine(routineId), await cleDeChiffrement(base)));
  }
  if (o.filter !== undefined) {
    sets.push("webhook_filter=?");
    params.push(JSON.stringify(o.filter));
  }
  if (!sets.length) return false;
  sets.push("updated_at=?");
  params.push(nowSeconds(), routineId, ownerUserId);
  const r = await base.run(
    `UPDATE editor_routines SET ${sets.join(", ")} WHERE id=? AND owner_user_id=?`,
    params,
  );
  return r.changes > 0;
}

/** Decrypted secret, by id alone: reserved to verifying the public delivery; unreadable (vault key): `null`, logged. */
export async function getRoutineWebhookSecret(x: Executeur, routineId: number): Promise<string | null> {
  const id = routineId;
  const row = await x.get<{ webhook_secret_enc: unknown }>(
    "SELECT webhook_secret_enc FROM editor_routines WHERE id=?",
    [id],
  );
  const enc = row?.webhook_secret_enc;
  if (typeof enc !== "string" || !enc) return null;
  try {
    return dechiffrerSecret(enc, aadWebhookRoutine(id));
  } catch (e) {
    if (!(e instanceof SecretIndechiffrable || e instanceof CleCoffreIndisponible)) throw e;
    log.warn(`[webhooks] webhook secret of routine ${id} unreadable (${e.message}): delivery ignored`);
    return null;
  }
}

/** True on the first presentation of a delivery (to process), false if replayed; TTL purge on the way. */
export async function recordWebhookDelivery(
  base: Base,
  deliveryId: string,
  routineId: number,
  ttlS = 86400.0,
): Promise<boolean> {
  const t = nowSeconds();
  return base.transaction(async (tx) => {
    await tx.run("DELETE FROM editor_webhook_deliveries WHERE received_at < ?", [t - ttlS]);
    const r = await tx.run(
      "INSERT INTO editor_webhook_deliveries(delivery_id, routine_id, received_at) VALUES(?,?,?) " +
        "ON CONFLICT(delivery_id, routine_id) DO NOTHING",
      [safeSlice(deliveryId, 0, 128), routineId, t],
    );
    return r.changes > 0;
  });
}

/** Removes the dedup mark of a delivery whose launch failed; never throws. */
export async function forgetWebhookDelivery(
  base: Base,
  deliveryId: string,
  routineId: number,
): Promise<boolean> {
  const id = safeSlice(deliveryId, 0, 128);
  try {
    const r = await base.run("DELETE FROM editor_webhook_deliveries WHERE delivery_id=? AND routine_id=?", [
      id,
      routineId,
    ]);
    return r.changes > 0;
  } catch (e) {
    log.warn(
      { err: e },
      `[webhooks] dedup not removed for delivery ${JSON.stringify(id)} (routine ${routineId}): a retry will be ignored`,
    );
    return false;
  }
}

export async function setRoutineEnabled(
  base: Base,
  routineId: number,
  ownerUserId: number,
  enabled: boolean,
): Promise<boolean> {
  const r = await base.run(
    "UPDATE editor_routines SET enabled=?, updated_at=? WHERE id=? AND owner_user_id=?",
    [enabled ? 1 : 0, nowSeconds(), routineId, ownerUserId],
  );
  return r.changes > 0;
}

/** Owner-scoped DELETE (runs by CASCADE); same transaction: chaining pointers of downstream routines, webhook dedup, recap. */
export async function deleteRoutine(base: Base, routineId: number, ownerUserId: number): Promise<boolean> {
  const rid = routineId;
  const uid = ownerUserId;
  return base.transaction(async (tx) => {
    const deleted =
      (await tx.run("DELETE FROM editor_routines WHERE id=? AND owner_user_id=?", [rid, uid])).changes > 0;
    if (deleted) {
      await tx.run(
        "UPDATE editor_routines SET trigger_after_id=NULL, updated_at=? WHERE trigger_after_id=?",
        [nowSeconds(), rid],
      );
      await tx.run("DELETE FROM editor_webhook_deliveries WHERE routine_id=?", [rid]);
      if (await hasTable(tx, "notifications"))
        await tx.run("DELETE FROM notifications WHERE owner_user_id=? AND ref_type='routine' AND ref_id=?", [
          uid,
          rid,
        ]);
    }
    return deleted;
  });
}

/** All enabled routines, all accounts (read by the leader). */
export async function listEnabledRoutines(x: Executeur): Promise<Routine[]> {
  return readEach(await x.all("SELECT * FROM editor_routines WHERE enabled=1"), readRoutine);
}

/** Enabled downstream routines pointing "after" this routine. */
export async function listChainedRoutines(x: Executeur, afterRoutineId: number): Promise<Routine[]> {
  return readEach(
    await x.all("SELECT * FROM editor_routines WHERE enabled=1 AND trigger_after_id=?", [afterRoutineId]),
    readRoutine,
  );
}

/** Guard against double firing per routine and per minute, atomic across processes; true if this tick wins it. */
export async function claimMinuteFire(base: Base, routineId: number, minuteKey: string): Promise<boolean> {
  return base.ecriture(
    async (tx) =>
      (
        await tx.run(
          "UPDATE editor_routines SET last_fire_minute=? " +
            "WHERE id=? AND (last_fire_minute IS NULL OR last_fire_minute != ?)",
          [minuteKey, routineId, minuteKey],
        )
      ).changes > 0,
  );
}

interface Admission {
  trigger: string;
  cap: number;
  workerBootId: string;
  /** Heartbeat age past which a run is dead: a routine has a single live running or waiting run, and no run passes the account's live waiting runs. */
  freshAfterS: number;
  /** A run past the cap is inserted `waiting` instead of refused. */
  queueWhenFull: boolean;
}

/** The created run, started now or waiting for a slot; or the refusal: the routine already has a live run (`overlap`), or no slot is free and the run may not wait (`full`). */
export type AdmissionResult = { id: number; waiting: boolean } | { refused: "overlap" | "full" };

/** Atomic admission (exclusive write): the account's cap of simultaneous runs, its queue kept first in, first out. */
export async function admitOrQueueRun(
  base: Base,
  routineId: number,
  ownerUserId: number,
  a: Admission,
): Promise<AdmissionResult> {
  const rid = routineId;
  const uid = ownerUserId;
  return base.ecriture(async (tx) => {
    const active = await tx.get(
      "SELECT COUNT(*) AS n FROM editor_routine_runs " +
        "WHERE routine_id=? AND status IN ('running','waiting') AND heartbeat_at >= ?",
      [rid, nowSeconds() - a.freshAfterS],
    );
    if (readCount(active) > 0) return { refused: "overlap" };
    const ahead = await tx.get(
      "SELECT COUNT(*) AS n FROM editor_routine_runs " +
        "WHERE owner_user_id=? AND status='waiting' AND heartbeat_at >= ?",
      [uid, nowSeconds() - a.freshAfterS],
    );
    const running = await tx.get(
      "SELECT COUNT(*) AS n FROM editor_routine_runs WHERE owner_user_id=? AND status='running'",
      [uid],
    );
    const waiting = readCount(ahead) > 0 || !(readCount(running) < a.cap);
    if (waiting && !a.queueWhenFull) return { refused: "full" };
    const t = nowSeconds();
    const id = await tx.insertId(
      "INSERT INTO editor_routine_runs(routine_id, owner_user_id, status, " +
        '"trigger", started_at, worker_boot_id, heartbeat_at) ' +
        "VALUES(?,?,?,?,?,?,?)",
      [rid, uid, waiting ? "waiting" : "running", a.trigger, t, a.workerBootId, t],
    );
    return { id, waiting };
  });
}

/** A waiting run started when it is the account's oldest live waiting run and a slot is free; true when it now runs. */
export async function promoteWaitingRun(
  base: Base,
  runId: number,
  o: { ownerUserId: number; cap: number; workerBootId: string; freshAfterS: number },
): Promise<boolean> {
  return base.ecriture(async (tx) => {
    const first = await tx.get(
      "SELECT id AS n FROM editor_routine_runs WHERE owner_user_id=? AND status='waiting' AND heartbeat_at >= ? " +
        "ORDER BY started_at, id LIMIT 1",
      [o.ownerUserId, nowSeconds() - o.freshAfterS],
    );
    if (first === undefined || readCount(first) !== runId) return false;
    const running = await tx.get(
      "SELECT COUNT(*) AS n FROM editor_routine_runs WHERE owner_user_id=? AND status='running'",
      [o.ownerUserId],
    );
    if (!(readCount(running) < o.cap)) return false;
    const t = nowSeconds();
    const r = await tx.run(
      "UPDATE editor_routine_runs SET status='running', started_at=?, heartbeat_at=?, worker_boot_id=? " +
        "WHERE id=? AND status='waiting'",
      [t, t, o.workerBootId, runId],
    );
    return r.changes > 0;
  });
}

/** A waiting run that will not start: `skipped` (no slot in time, server stopping) or `cancelled` (stopped by its owner). */
export async function endWaitingRun(
  base: Base,
  runId: number,
  o: { status: "skipped" | "cancelled"; reason: RoutineRunReason | "" },
): Promise<boolean> {
  return finishRun(
    base,
    runId,
    "UPDATE editor_routine_runs SET status=?, ended_at=?, duration_ms=0, error=? WHERE id=? AND status='waiting'",
    [o.status, nowSeconds(), o.reason, runId],
  );
}

/** A run not launched (cap, routine disabled…) logged as `skipped`, terminal from insertion. */
export async function insertSkippedRun(
  base: Base,
  routineId: number,
  ownerUserId: number,
  o: { trigger: string; reason: RoutineRunReason },
): Promise<number> {
  const t = nowSeconds();
  return base.transaction(async (tx) => {
    const runId = await tx.insertId(
      "INSERT INTO editor_routine_runs(routine_id, owner_user_id, status, " +
        '"trigger", started_at, ended_at, duration_ms, error) ' +
        "VALUES(?,?,'skipped',?,?,?,0,?)",
      [routineId, ownerUserId, o.trigger, t, t, o.reason],
    );
    await enforceRunsKeep(tx, runId);
    return runId;
  });
}

/** `runs_keep` of the run's routine: only the most recent finished runs stay; a `running` or `waiting` run is neither counted nor deleted. */
async function enforceRunsKeep(x: Executeur, runId: number): Promise<number> {
  const row = await x.get(
    "SELECT r.routine_id AS rid, t.runs_keep AS keep FROM editor_routine_runs r " +
      "JOIN editor_routines t ON t.id=r.routine_id WHERE r.id=?",
    [runId],
  );
  if (!row) return 0;
  const { rid, keep } = readKeepRow(row);
  if (keep <= 0) return 0;
  const r = await x.run(
    "DELETE FROM editor_routine_runs WHERE routine_id=? AND status NOT IN ('running','waiting') " +
      "AND id NOT IN (SELECT id FROM (SELECT id FROM editor_routine_runs WHERE routine_id=? " +
      "AND status NOT IN ('running','waiting') ORDER BY started_at DESC, id DESC LIMIT ?) AS kept)",
    [rid, rid, keep],
  );
  return r.changes;
}

/** Terminal transition guarded by its `WHERE status=…`, then `runs_keep` in the same transaction. */
async function finishRun(base: Base, runId: number, sql: string, params: Valeur[]): Promise<boolean> {
  return base.transaction(async (tx) => {
    const done = (await tx.run(sql, params)).changes > 0;
    if (done) await enforceRunsKeep(tx, runId);
    return done;
  });
}

export interface RunReport {
  inputTokens?: number;
  outputTokens?: number;
  durationMs?: number;
  summary?: string;
  files?: readonly unknown[] | null;
}

export async function markRunOk(
  base: Base,
  runId: number,
  b: RunReport & { toolLimitReached?: boolean } = {},
): Promise<boolean> {
  return finishRun(
    base,
    runId,
    "UPDATE editor_routine_runs SET status='ok', ended_at=?, duration_ms=?, " +
      "input_tokens=?, output_tokens=?, summary=?, tool_limit_reached=?, files=? " +
      "WHERE id=? AND status='running'",
    [
      nowSeconds(),
      wholeCount(b.durationMs),
      wholeCount(b.inputTokens),
      wholeCount(b.outputTokens),
      safeSlice(b.summary || "", 0, 4000),
      b.toolLimitReached ? 1 : 0,
      JSON.stringify(sanitizeRunFiles(b.files ?? null)),
      runId,
    ],
  );
}

/** Failure with its report (partial answer, tokens, files): an interrupted generation keeps what it did. */
export async function markRunError(
  base: Base,
  runId: number,
  b: RunReport & { error: string },
): Promise<boolean> {
  return finishRun(
    base,
    runId,
    "UPDATE editor_routine_runs SET status='error', ended_at=?, " +
      "duration_ms=?, error=?, summary=?, input_tokens=?, output_tokens=?, " +
      "files=? WHERE id=? AND status='running'",
    [
      nowSeconds(),
      wholeCount(b.durationMs),
      safeSlice(b.error || "", 0, 1000),
      safeSlice(b.summary || "", 0, 4000),
      wholeCount(b.inputTokens),
      wholeCount(b.outputTokens),
      JSON.stringify(sanitizeRunFiles(b.files ?? null)),
      runId,
    ],
  );
}

/** An admitted run requalified as `skipped` (routine deleted or disabled before it started). */
export async function markRunSkipped(
  base: Base,
  runId: number,
  o: { reason: RoutineRunReason; durationMs?: number },
): Promise<boolean> {
  return finishRun(
    base,
    runId,
    "UPDATE editor_routine_runs SET status='skipped', ended_at=?, duration_ms=?, error=? WHERE id=? AND status='running'",
    [nowSeconds(), wholeCount(o.durationMs), o.reason, runId],
  );
}

/** Voluntary stop ("Stop" button): dedicated terminal status, no summary or files. */
export async function markRunCancelled(base: Base, runId: number, durationMs = 0): Promise<boolean> {
  return finishRun(
    base,
    runId,
    "UPDATE editor_routine_runs SET status='cancelled', ended_at=?, duration_ms=? WHERE id=? AND status='running'",
    [nowSeconds(), wholeCount(durationMs), runId],
  );
}

/** A run stopped by its owner, from any process: a waiting run ends `cancelled` (promoted meanwhile, it is treated as running), a running run too when its heartbeat is stale; its status, `null` when only the process running it can stop it. */
export async function cancelRun(base: Base, uid: number, run: RoutineRun): Promise<string | null> {
  let current = run;
  if (current.status === "waiting") {
    if (await endWaitingRun(base, run.id, { status: "cancelled", reason: "" })) return "cancelled";
    current = (await getRun(base, run.id, uid)) ?? current;
  }
  if (current.status !== "running") return current.status;
  const hb = current.heartbeat_at;
  if (hb !== null && nowSeconds() - hb <= ORPHAN_STALE_AFTER_S) return null;
  const start = current.started_at || nowSeconds();
  const duration = Math.trunc(Math.max(0, (hb ?? start) - start) * 1000);
  return (await markRunCancelled(base, run.id, duration)) ? "cancelled" : current.status;
}

/** One given run, owner-scoped. */
export async function getRun(x: Executeur, runId: number, ownerUserId: number): Promise<RoutineRun | null> {
  const r = await x.get("SELECT * FROM editor_routine_runs WHERE id=? AND owner_user_id=?", [
    runId,
    ownerUserId,
  ]);
  return r ? readRun(r) : null;
}

export async function heartbeatRun(base: Base, runId: number): Promise<boolean> {
  const r = await base.run(
    "UPDATE editor_routine_runs SET heartbeat_at=? WHERE id=? AND status IN ('running','waiting')",
    [nowSeconds(), runId],
  );
  return r.changes > 0;
}

/** `running` runs with a stale heartbeat moved to `orphaned` (duration = last sign of life − start), stale `waiting` runs to `skipped`; number reconciled. */
export async function reconcileOrphans(base: Base, staleAfterS = ORPHAN_STALE_AFTER_S): Promise<number> {
  const t = nowSeconds();
  const duration = castInt("ROUND((COALESCE(heartbeat_at, started_at) - started_at) * 1000)", base.dialecte);
  const running = await base.run(
    `UPDATE editor_routine_runs SET status='orphaned', ended_at=?, duration_ms=${duration}, ` +
      "error='process_stopped' " +
      "WHERE status='running' AND (heartbeat_at IS NULL OR heartbeat_at < ?)",
    [t, t - staleAfterS],
  );
  const waiting = await base.run(
    "UPDATE editor_routine_runs SET status='skipped', ended_at=?, duration_ms=0, " +
      "error='process_stopped' " +
      "WHERE status='waiting' AND (heartbeat_at IS NULL OR heartbeat_at < ?)",
    [t, t - staleAfterS],
  );
  return running.changes + waiting.changes;
}

/** Running and waiting runs of a routine (owner-scoped). */
export async function listActiveRuns(
  x: Executeur,
  routineId: number,
  ownerUserId: number,
): Promise<RoutineRun[]> {
  return readEach(
    await x.all(
      "SELECT * FROM editor_routine_runs WHERE routine_id=? AND owner_user_id=? AND status IN ('running','waiting')",
      [routineId, ownerUserId],
    ),
    readRun,
  );
}

/** Runs among `runIds` whose routine is now off. */
export async function runsOfRoutinesOff(x: Executeur, runIds: readonly number[]): Promise<RoutineRun[]> {
  if (runIds.length === 0) return [];
  return readEach(
    await x.all(
      `SELECT * FROM editor_routine_runs WHERE id IN (${runIds.map(() => "?").join(",")}) ` +
        "AND routine_id IN (SELECT id FROM editor_routines WHERE enabled<>1)",
      [...runIds],
    ),
    readRun,
  );
}

/** Run log of a routine (owner-scoped), newest first; `files` decoded. */
export async function listRuns(
  x: Executeur,
  routineId: number,
  ownerUserId: number,
  o: { limit?: number; offset?: number } = {},
): Promise<RoutineRun[]> {
  const limit = Math.max(1, Math.min(Math.trunc(o.limit || 50), 500));
  const offset = Math.max(0, Math.trunc(o.offset || 0));
  const rows = await x.all(
    "SELECT * FROM editor_routine_runs WHERE routine_id=? AND owner_user_id=? " +
      "ORDER BY started_at DESC, id DESC LIMIT ? OFFSET ?",
    [routineId, ownerUserId, limit, offset],
  );
  return readEach(rows, readRun);
}
