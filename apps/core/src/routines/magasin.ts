// SPDX-License-Identifier: MIT
/** apps/core/src/routines/magasin.ts — routines planifiées et journal de leurs exécutions (scheduling/routines_store.py) : CRUD cloisonné par propriétaire, admission atomique, transitions terminales, rétention, dédup des webhooks, secret de webhook chiffré par le coffre. */
import { estDict, pyJsonDumps, reprPy, safeSlice } from "@elpis/common";
import type { Dict } from "@elpis/common";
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
} from "./rows-schema";
import type { LastRun, Routine, RoutineRun } from "./rows-schema";

const log = journal("routines");

/** Champs secrets (et référence au coffre) jamais persistés dans le snapshot MCP d'une routine : re-résolus à l'exécution. */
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

/** `time.time()`. */
function maintenant(): number {
  return Date.now() / 1000;
}

const dumps = (v: unknown): string => pyJsonDumps(v, { ensureAscii: false });

/** A usage figure written to a run: a whole number of at least 0; a figure that is not a finite number is 0, so closing a run never fails on it. */
function wholeCount(n: number | undefined): number {
  if (n === undefined || !Number.isFinite(n)) return 0;
  return Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.trunc(n)));
}

/** Titre d'une notification de fin de run : source unique de l'émetteur et du renommage. */
export function routineNotificationTitle(
  name: string | null | undefined,
  routineId: number,
  ok: boolean,
): string {
  const label = (name || "").trim() || `Routine #${routineId}`;
  return ok ? `Routine « ${label} » terminée` : `Routine « ${label} » en échec`;
}

/** Forme des serveurs MCP gardée (type, url, catégories…), secrets retirés. */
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
      await base.run("DELETE FROM editor_webhook_deliveries WHERE received_at < ?", [maintenant() - ttlS])
    ).changes;
    if (n) log.info(`[maintenance] ${n} livraison(s) webhook purgée(s).`);
    return n;
  } catch (e) {
    log.debug({ err: e }, "[maintenance] purge_webhook_deliveries failed (non-fatal)");
    return 0;
  }
}

/** Runs terminés de plus de `retentionDays` jours ; un run `running` n'est jamais touché ; `<= 0` : rien. */
export async function purgeRoutineRuns(base: Base, retentionDays = 180): Promise<number> {
  if (retentionDays <= 0) return 0;
  try {
    const n = (
      await base.run("DELETE FROM editor_routine_runs WHERE started_at < ? AND status != 'running'", [
        maintenant() - retentionDays * 86400,
      ])
    ).changes;
    if (n) log.info(`[maintenance] ${n} editor_routine_runs purgé(s) (>${retentionDays}j).`);
    return n;
  } catch (e) {
    log.debug({ err: e }, "[maintenance] purge_routine_runs failed (non-fatal)");
    return 0;
  }
}

export interface ChampsRoutine {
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

export async function createRoutine(base: Base, ownerUserId: number, c: ChampsRoutine): Promise<number> {
  const t = maintenant();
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
        dumps(stripMcpSecrets(c.mcp_servers)),
        dumps(sanitizeSkills(c.skills ?? null)),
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

/** Routine of the list: its latest run and the number of runs in progress come with it. */
export interface ListedRoutine extends Routine {
  last_run: LastRun | null;
  running_count: number;
}

/** Routines du compte, plus récentes d'abord, avec l'état de leur dernier run et le nombre de runs en cours (deux requêtes agrégées). */
export async function listRoutines(x: Executeur, ownerUserId: number): Promise<ListedRoutine[]> {
  const rows = readEach(
    await x.all("SELECT * FROM editor_routines WHERE owner_user_id=? ORDER BY created_at DESC", [
      ownerUserId,
    ]),
    readRoutine,
  );
  if (!rows.length) return [];
  const derniers = new Map<number, LastRun>();
  for (const d of readEach(
    await x.all(
      "SELECT routine_id, status, started_at, ended_at, duration_ms " +
        "FROM editor_routine_runs r WHERE owner_user_id=? AND id=(" +
        "  SELECT id FROM editor_routine_runs " +
        "  WHERE routine_id=r.routine_id AND owner_user_id=r.owner_user_id " +
        "  ORDER BY started_at DESC, id DESC LIMIT 1)",
      [ownerUserId],
    ),
    readLastRun,
  ))
    derniers.set(d.routine_id, d);
  const enCours = new Map<number, number>();
  for (const rr of readEach(
    await x.all(
      "SELECT routine_id, COUNT(*) AS n FROM editor_routine_runs " +
        "WHERE owner_user_id=? AND status='running' GROUP BY routine_id",
      [ownerUserId],
    ),
    readRunningCount,
  ))
    enCours.set(rr.routine_id, rr.n);
  return rows.map((r) => ({
    ...r,
    last_run: derniers.get(r.id) ?? null,
    running_count: enCours.get(r.id) ?? 0,
  }));
}

/** Cloisonnée : la routine n'est rendue qu'à son propriétaire. */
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

/** Par id seul : réservé à l'exécuteur et à la livraison webhook, jamais à une route de compte. */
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

/** Champs où `null` est une valeur à écrire (NULL), pas « inchangé ». */
const NULLABLE = new Set(["model", "connector_id", "trigger_after_id"]);
const BOOLEENS = new Set(["thinking_mode", "enabled", "agents_enabled"]);

/** UPDATE cloisonné (clé absente = inchangée) ; un renommage réécrit les titres du récap ; vrai si la routine existe et a été touchée. */
export async function updateRoutine(
  base: Base,
  routineId: number,
  ownerUserId: number,
  champs: Readonly<Record<string, unknown>>,
): Promise<boolean> {
  const f: Record<string, unknown> = { ...champs };
  if (Object.hasOwn(f, "mcp_servers")) {
    f["mcp_snapshot"] = dumps(stripMcpSecrets(f["mcp_servers"]));
    delete f["mcp_servers"];
  }
  if (Object.hasOwn(f, "skills")) f["skills"] = dumps(sanitizeSkills(f["skills"]));
  for (const k of ["runs_keep", "notify_keep"]) if (Object.hasOwn(f, k)) f[k] = normKeep(f[k]);
  if (Object.hasOwn(f, "notify_on")) f["notify_on"] = normNotifyOn(f["notify_on"]);
  const sets: string[] = [];
  const params: Valeur[] = [];
  for (const k of UPDATABLE) {
    if (!Object.hasOwn(f, k)) continue;
    const brut = f[k];
    if ((brut === null || brut === undefined) && !NULLABLE.has(k)) continue;
    sets.push(`${k}=?`);
    if (BOOLEENS.has(k) && typeof brut !== "boolean") throw new TypeError(`${k} must be a boolean`);
    params.push(typeof brut === "boolean" ? (brut ? 1 : 0) : ((brut ?? null) as Valeur));
  }
  const rid = routineId;
  const uid = ownerUserId;
  if (!sets.length)
    return (
      (await base.get("SELECT 1 AS un FROM editor_routines WHERE id=? AND owner_user_id=?", [rid, uid])) !==
      undefined
    );
  sets.push("updated_at=?");
  params.push(maintenant(), rid, uid);
  return base.transaction(async (tx) => {
    const touchee =
      (await tx.run(`UPDATE editor_routines SET ${sets.join(", ")} WHERE id=? AND owner_user_id=?`, params))
        .changes > 0;
    if (touchee && Object.hasOwn(f, "name") && (await hasTable(tx, "notifications"))) {
      const nom = f["name"] as string | null;
      for (const [kind, ok] of [
        ["routine_ok", true],
        ["routine_error", false],
      ] as const)
        await tx.run(
          "UPDATE notifications SET title=? WHERE owner_user_id=? AND ref_type='routine' AND ref_id=? AND kind=?",
          [routineNotificationTitle(nom, rid, ok), uid, rid, kind],
        );
    }
    return touchee;
  });
}

/** Déclencheur webhook (cloisonné) ; un champ `undefined` reste inchangé ; le secret est chiffré par la clé du coffre (refus `secret_key_unavailable` sans clé) ; faux si rien à écrire ou routine absente. */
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
    params.push(dumps(o.filter));
  }
  if (!sets.length) return false;
  sets.push("updated_at=?");
  params.push(maintenant(), routineId, ownerUserId);
  const r = await base.run(
    `UPDATE editor_routines SET ${sets.join(", ")} WHERE id=? AND owner_user_id=?`,
    params,
  );
  return r.changes > 0;
}

/** Secret déchiffré, par id seul : réservé à la vérification de la livraison publique ; illisible (clé du coffre) : `null`, journalisé. */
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
    log.warn(`[webhooks] secret du webhook de la routine ${id} illisible (${e.message}) : livraison ignorée`);
    return null;
  }
}

/** Vrai à la première présentation d'une livraison (à traiter), faux si rejouée ; purge du TTL au passage. */
export async function recordWebhookDelivery(
  base: Base,
  deliveryId: string,
  routineId: number,
  ttlS = 86400.0,
): Promise<boolean> {
  const t = maintenant();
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

/** Retire la marque de dédup d'une livraison dont le lancement a échoué ; ne lève jamais. */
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
      `[webhooks] dédup non retirée pour la livraison ${reprPy(id)} (routine ${routineId}) — un retry sera ignoré`,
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
    [enabled ? 1 : 0, maintenant(), routineId, ownerUserId],
  );
  return r.changes > 0;
}

/** DELETE cloisonné (runs en CASCADE) ; même transaction : pointeurs d'enchaînement des avales, dédup webhook, récap. */
export async function deleteRoutine(base: Base, routineId: number, ownerUserId: number): Promise<boolean> {
  const rid = routineId;
  const uid = ownerUserId;
  return base.transaction(async (tx) => {
    const supprimee =
      (await tx.run("DELETE FROM editor_routines WHERE id=? AND owner_user_id=?", [rid, uid])).changes > 0;
    if (supprimee) {
      await tx.run(
        "UPDATE editor_routines SET trigger_after_id=NULL, updated_at=? WHERE trigger_after_id=?",
        [maintenant(), rid],
      );
      await tx.run("DELETE FROM editor_webhook_deliveries WHERE routine_id=?", [rid]);
      if (await hasTable(tx, "notifications"))
        await tx.run("DELETE FROM notifications WHERE owner_user_id=? AND ref_type='routine' AND ref_id=?", [
          uid,
          rid,
        ]);
    }
    return supprimee;
  });
}

/** Toutes les routines actives, tous comptes (lu par le leader). */
export async function listEnabledRoutines(x: Executeur): Promise<Routine[]> {
  return readEach(await x.all("SELECT * FROM editor_routines WHERE enabled=1"), readRoutine);
}

/** Routines avales actives pointant « après » cette routine. */
export async function listChainedRoutines(x: Executeur, afterRoutineId: number): Promise<Routine[]> {
  return readEach(
    await x.all("SELECT * FROM editor_routines WHERE enabled=1 AND trigger_after_id=?", [afterRoutineId]),
    readRoutine,
  );
}

/** Garde anti-double déclenchement par routine et par minute, atomique entre process ; vrai si ce tick la gagne. */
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

/** Runs `running` de la routine ; avec `freshAfterS`, seulement ceux au battement frais (un orphelin ne compte pas). */
export async function countRunningForRoutine(
  x: Executeur,
  routineId: number,
  freshAfterS: number | null = null,
): Promise<number> {
  const r =
    freshAfterS !== null
      ? await x.get(
          "SELECT COUNT(*) AS n FROM editor_routine_runs " +
            "WHERE routine_id=? AND status='running' AND heartbeat_at >= ?",
          [routineId, maintenant() - freshAfterS],
        )
      : await x.get("SELECT COUNT(*) AS n FROM editor_routine_runs WHERE routine_id=? AND status='running'", [
          routineId,
        ]);
  return readCount(r);
}

export interface Admission {
  trigger: string;
  cap: number;
  workerBootId: string;
  overlapFreshAfterS?: number | null;
}

/** Admission atomique (écriture exclusive) : plafond de runs simultanés du compte et, avec `overlapFreshAfterS`, un seul run actif par routine ; id du run créé ou `null`. */
export async function admitAndInsertRun(
  base: Base,
  routineId: number,
  ownerUserId: number,
  a: Admission,
): Promise<number | null> {
  const rid = routineId;
  const uid = ownerUserId;
  return base.ecriture(async (tx) => {
    const fraicheur = a.overlapFreshAfterS ?? null;
    if (fraicheur !== null) {
      const actifs = await tx.get(
        "SELECT COUNT(*) AS n FROM editor_routine_runs " +
          "WHERE routine_id=? AND status='running' AND heartbeat_at >= ?",
        [rid, maintenant() - fraicheur],
      );
      if (readCount(actifs) > 0) return null;
    }
    const enCours = await tx.get(
      "SELECT COUNT(*) AS n FROM editor_routine_runs WHERE owner_user_id=? AND status='running'",
      [uid],
    );
    if (!(readCount(enCours) < a.cap)) return null;
    const t = maintenant();
    return tx.insertId(
      "INSERT INTO editor_routine_runs(routine_id, owner_user_id, status, " +
        '"trigger", started_at, worker_boot_id, heartbeat_at) ' +
        "VALUES(?,?,'running',?,?,?,?)",
      [rid, uid, a.trigger, t, a.workerBootId, t],
    );
  });
}

/** Run non lancé (plafond, routine désactivée…) journalisé `skipped`, terminal dès l'insertion. */
export async function insertSkippedRun(
  base: Base,
  routineId: number,
  ownerUserId: number,
  o: { trigger: string; reason: string },
): Promise<number> {
  const t = maintenant();
  return base.transaction(async (tx) => {
    const runId = await tx.insertId(
      "INSERT INTO editor_routine_runs(routine_id, owner_user_id, status, " +
        '"trigger", started_at, ended_at, duration_ms, error) ' +
        "VALUES(?,?,'skipped',?,?,?,0,?)",
      [routineId, ownerUserId, o.trigger, t, t, safeSlice(o.reason || "", 0, 500)],
    );
    await enforceRunsKeep(tx, runId);
    return runId;
  });
}

/** `runs_keep` de la routine du run : seuls les runs terminés les plus récents restent ; un run `running` n'est ni compté ni supprimé. */
export async function enforceRunsKeep(x: Executeur, runId: number): Promise<number> {
  const row = await x.get(
    "SELECT r.routine_id AS rid, t.runs_keep AS keep FROM editor_routine_runs r " +
      "JOIN editor_routines t ON t.id=r.routine_id WHERE r.id=?",
    [runId],
  );
  if (!row) return 0;
  const { rid, keep } = readKeepRow(row);
  if (keep <= 0) return 0;
  const r = await x.run(
    "DELETE FROM editor_routine_runs WHERE routine_id=? AND status!='running' " +
      "AND id NOT IN (SELECT id FROM (SELECT id FROM editor_routine_runs WHERE routine_id=? " +
      "AND status!='running' ORDER BY started_at DESC, id DESC LIMIT ?) AS garde)",
    [rid, rid, keep],
  );
  return r.changes;
}

/** Transition terminale gardée `WHERE status='running'`, puis `runs_keep` dans la même transaction. */
async function terminer(base: Base, runId: number, sql: string, params: Valeur[]): Promise<boolean> {
  return base.transaction(async (tx) => {
    const fait = (await tx.run(sql, params)).changes > 0;
    if (fait) await enforceRunsKeep(tx, runId);
    return fait;
  });
}

export interface Bilan {
  inputTokens?: number;
  outputTokens?: number;
  durationMs?: number;
  summary?: string;
  files?: readonly unknown[] | null;
}

export async function markRunOk(
  base: Base,
  runId: number,
  b: Bilan & { toolLimitReached?: boolean } = {},
): Promise<boolean> {
  return terminer(
    base,
    runId,
    "UPDATE editor_routine_runs SET status='ok', ended_at=?, duration_ms=?, " +
      "input_tokens=?, output_tokens=?, summary=?, tool_limit_reached=?, files=? " +
      "WHERE id=? AND status='running'",
    [
      maintenant(),
      wholeCount(b.durationMs),
      wholeCount(b.inputTokens),
      wholeCount(b.outputTokens),
      safeSlice(b.summary || "", 0, 4000),
      b.toolLimitReached ? 1 : 0,
      dumps(sanitizeRunFiles(b.files ?? null)),
      runId,
    ],
  );
}

/** Échec avec son bilan (réponse partielle, jetons, fichiers) : une génération interrompue garde ce qu'elle a fait. */
export async function markRunError(
  base: Base,
  runId: number,
  b: Bilan & { error: string },
): Promise<boolean> {
  return terminer(
    base,
    runId,
    "UPDATE editor_routine_runs SET status='error', ended_at=?, " +
      "duration_ms=?, error=?, summary=?, input_tokens=?, output_tokens=?, " +
      "files=? WHERE id=? AND status='running'",
    [
      maintenant(),
      wholeCount(b.durationMs),
      safeSlice(b.error || "", 0, 1000),
      safeSlice(b.summary || "", 0, 4000),
      wholeCount(b.inputTokens),
      wholeCount(b.outputTokens),
      dumps(sanitizeRunFiles(b.files ?? null)),
      runId,
    ],
  );
}

/** Run admis requalifié `skipped` (routine supprimée ou désactivée avant son démarrage). */
export async function markRunSkipped(
  base: Base,
  runId: number,
  o: { reason: string; durationMs?: number },
): Promise<boolean> {
  return terminer(
    base,
    runId,
    "UPDATE editor_routine_runs SET status='skipped', ended_at=?, duration_ms=?, error=? WHERE id=? AND status='running'",
    [maintenant(), wholeCount(o.durationMs), safeSlice(o.reason || "", 0, 500), runId],
  );
}

/** Arrêt volontaire (bouton « Arrêter ») : statut terminal dédié, sans résumé ni fichiers. */
export async function markRunCancelled(base: Base, runId: number, durationMs = 0): Promise<boolean> {
  return terminer(
    base,
    runId,
    "UPDATE editor_routine_runs SET status='cancelled', ended_at=?, duration_ms=? WHERE id=? AND status='running'",
    [maintenant(), wholeCount(durationMs), runId],
  );
}

/** Un run précis, cloisonné par propriétaire. */
export async function getRun(x: Executeur, runId: number, ownerUserId: number): Promise<RoutineRun | null> {
  const r = await x.get("SELECT * FROM editor_routine_runs WHERE id=? AND owner_user_id=?", [
    runId,
    ownerUserId,
  ]);
  return r ? readRun(r) : null;
}

export async function heartbeatRun(base: Base, runId: number): Promise<boolean> {
  const r = await base.run("UPDATE editor_routine_runs SET heartbeat_at=? WHERE id=? AND status='running'", [
    maintenant(),
    runId,
  ]);
  return r.changes > 0;
}

/** Runs `running` au battement périmé passés `orphaned` (durée = dernier signe de vie − départ) ; nombre réconcilié. */
export async function reconcileOrphans(base: Base, staleAfterS = 300.0): Promise<number> {
  const t = maintenant();
  const duree = castInt("ROUND((COALESCE(heartbeat_at, started_at) - started_at) * 1000)", base.dialecte);
  const r = await base.run(
    `UPDATE editor_routine_runs SET status='orphaned', ended_at=?, duration_ms=${duree}, ` +
      "error='reconciled: heartbeat périmé (processus arrêté ?)' " +
      "WHERE status='running' AND (heartbeat_at IS NULL OR heartbeat_at < ?)",
    [t, t - staleAfterS],
  );
  return r.changes;
}

/** Journal des runs d'une routine (cloisonné), plus récents d'abord ; `files` décodé. */
export async function listRuns(
  x: Executeur,
  routineId: number,
  ownerUserId: number,
  o: { limit?: number; offset?: number } = {},
): Promise<RoutineRun[]> {
  const limite = Math.max(1, Math.min(Math.trunc(o.limit || 50), 500));
  const decalage = Math.max(0, Math.trunc(o.offset || 0));
  const lignes = await x.all(
    "SELECT * FROM editor_routine_runs WHERE routine_id=? AND owner_user_id=? " +
      "ORDER BY started_at DESC, id DESC LIMIT ? OFFSET ?",
    [routineId, ownerUserId, limite, decalage],
  );
  return readEach(lignes, readRun);
}
