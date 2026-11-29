// SPDX-License-Identifier: MIT
/** apps/core/src/observability/prometheus.ts — exposition Prometheus de `/api/admin/metrics/prometheus` : jauges de la base, de l'usage par fenêtre, du système, du process et du serveur LLM (routes/admin/metrics.py). */
import { bestEffort, fixedText, safeSlice } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { jsonGet } from "@elpis/db";
import type { Executeur, Valeur } from "@elpis/db";
import { egauxEnTempsConstant } from "@elpis/security";

import { lastHeartbeatAt } from "./echantillonneur";
import type { Echantillons } from "./echantillonneur";
import { storedFigure, storedLabel } from "./figures-schema";
import type { SystemeMetriques } from "./providers/base";
import { businessSql } from "./providers/usage";

const FENETRES: readonly (readonly [string, number])[] = [
  ["1d", 86400],
  ["7d", 7 * 86400],
  ["30d", 30 * 86400],
];

/** Jeton présenté (`Authorization: Bearer …`, sinon `?token=`) comparé à temps constant ; jamais journalisé. */
export function scrapeAutorise(
  jeton: string,
  authorization: string,
  tokenRequete: string | undefined,
): boolean {
  if (!jeton) return false;
  let presente = "";
  if (authorization.toLowerCase().startsWith("bearer ")) presente = authorization.slice(7).trim();
  if (!presente) presente = (tokenRequete ?? "").trim();
  if (!presente) return false;
  const ascii = (t: string): boolean => [...t].every((c) => c.charCodeAt(0) < 0x80);
  if (!ascii(jeton) || !ascii(presente)) return false;
  return egauxEnTempsConstant(Buffer.from(jeton), Buffer.from(presente));
}

/** `_esc` : valeur de label sans antislash ni guillemet, retours et caractères de contrôle remplacés par une espace (une métrique par ligne), « unknown » si vide, 120 caractères au plus. */
function echapper(v: unknown): string {
  return safeSlice(
    storedLabel(v, "unknown")
      .replaceAll("\\", "")
      .replaceAll('"', "")
      // eslint-disable-next-line no-control-regex -- retours et caractères de contrôle retirés d'une étiquette
      .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/gu, " "),
    0,
    120,
  );
}

/** A cell as the text of a sample: `0` for a null cell, the integer part of a figure, `null` when the cell does not read (no sample is written). */
function entier(v: unknown): string | null {
  if (v === null || v === undefined) return "0";
  const n = storedFigure(v, "scrape count");
  return n === undefined ? null : String(Math.trunc(n) || 0);
}

/** `round(x, n)` of a cell: `0` for a null or zero cell, `null` when the cell does not read. */
function arrondiOuZero(v: unknown, n: number): string | null {
  if (v === null || v === undefined) return "0";
  const x = storedFigure(v, "scrape average");
  return x === undefined ? null : x === 0 ? "0" : String(Number(fixedText(x, n)));
}

/** Age (s) of a timestamp rounded to 0.1: `-1` when there is none (null or 0), `null` when the cell does not read. */
function age(maintenant: number, quand: unknown): string | null {
  if (quand === null || quand === undefined) return "-1";
  const t = storedFigure(quand, "scrape timestamp");
  return t === undefined ? null : t === 0 ? "-1" : String(Number(fixedText(maintenant - t, 1)));
}

/** One sample line, written only when its value reads. */
function put(lignes: string[], serie: string, valeur: string | null): void {
  if (valeur !== null) lignes.push(`${serie} ${valeur}`);
}

export interface SourcesPrometheus {
  readonly base: Executeur;
  readonly systeme: Pick<SystemeMetriques, "virtualMemory" | "diskUsage">;
  readonly cpuPourcent: () => number;
  readonly echantillons: Echantillons;
  readonly pid: number;
  readonly santeLlm: () => Promise<Dict>;
}

async function jaugesBase(x: Executeur, lignes: string[]): Promise<void> {
  const un = async (sql: string, params: Valeur[] = []): Promise<unknown> =>
    ((await x.valeurs(sql, params))[0] ?? [])[0];
  const maintenant = (): number => Date.now() / 1000;
  const jauge = (nom: string, aide: string, valeur: string | null): void => {
    lignes.push(`# HELP ${nom} ${aide}`, `# TYPE ${nom} gauge`);
    put(lignes, nom, valeur);
  };
  jauge("elpis_users_total", "Total registered users", entier(await un("SELECT COUNT(*) FROM users")));
  jauge(
    "elpis_chats_active",
    "Total active chats",
    entier(await un("SELECT COUNT(*) FROM chats WHERE archived=0")),
  );
  jauge(
    "elpis_messages_total",
    "Total assistant messages",
    entier(
      await un(`
            SELECT COUNT(*) FROM metric_events
            WHERE event_type='message_sent'
              AND ${jsonGet("tags_json", "role", x.dialecte)} = 'assistant'
        `),
    ),
  );
  const depuis24h = maintenant() - 86400;
  const depuis1h = maintenant() - 3600;
  const tps = await un("SELECT AVG(value) FROM metric_events WHERE event_type='write_tps' AND created_at>?", [
    depuis1h,
  ]);
  jauge("elpis_avg_tps", "Average tokens per second (1h)", arrondiOuZero(tps, 2));
  const latence = await un(
    "SELECT AVG(value) FROM metric_events WHERE event_type='llm_latency' AND created_at>?",
    [depuis1h],
  );
  jauge("elpis_avg_latency_seconds", "Average LLM latency in seconds (1h)", arrondiOuZero(latence, 3));
  jauge(
    "elpis_rag_hits_24h",
    "RAG queries in last 24 hours",
    entier(
      await un("SELECT COUNT(*) FROM metric_events WHERE event_type='rag_hit' AND created_at>?", [depuis24h]),
    ),
  );
  jauge(
    "elpis_tool_calls_24h",
    "Tool calls in last 24 hours",
    entier(
      await un("SELECT COUNT(*) FROM metric_events WHERE event_type='tool_call' AND created_at>?", [
        depuis24h,
      ]),
    ),
  );
  for (const [nom, aide] of [
    ["elpis_tokens_total", "Tokens consumed over the window"],
    ["elpis_turns_total", "LLM turns over the window"],
    ["elpis_tokens_by_model", "Tokens per model over the window"],
    ["elpis_tokens_by_source", "Tokens per source over the window"],
    ["elpis_turns_by_source", "LLM turns per source over the window"],
    ["elpis_turns_by_status", "LLM turns per outcome over the window"],
    ["elpis_tokens_offhours", "Tokens produced outside business hours"],
  ])
    lignes.push(`# HELP ${nom} ${aide}`, `# TYPE ${nom} gauge`);
  const hors = `NOT ${businessSql(x.dialecte)}`;
  for (const [fenetre, secondes] of FENETRES) {
    const depuis = maintenant() - secondes;
    const [t] = await x.valeurs(
      "SELECT COALESCE(SUM(input_tokens+output_tokens),0), COUNT(*), " +
        `COALESCE(SUM(CASE WHEN ${hors} THEN input_tokens+output_tokens ` +
        "ELSE 0 END),0) FROM usage_events WHERE ts>?",
      [depuis],
    );
    const totaux = t ?? [0, 0, 0];
    put(lignes, `elpis_tokens_total{window="${fenetre}"}`, entier(totaux[0]));
    put(lignes, `elpis_turns_total{window="${fenetre}"}`, entier(totaux[1]));
    put(lignes, `elpis_tokens_offhours{window="${fenetre}"}`, entier(totaux[2]));
    for (const r of await x.valeurs(
      "SELECT model, COALESCE(SUM(input_tokens+output_tokens),0) FROM usage_events WHERE ts>? GROUP BY model",
      [depuis],
    ))
      put(lignes, `elpis_tokens_by_model{window="${fenetre}",model="${echapper(r[0])}"}`, entier(r[1]));
    for (const r of await x.valeurs(
      "SELECT source, COALESCE(SUM(input_tokens+output_tokens),0), COUNT(*) " +
        "FROM usage_events WHERE ts>? GROUP BY source",
      [depuis],
    )) {
      const source = echapper(r[0]);
      put(lignes, `elpis_tokens_by_source{window="${fenetre}",source="${source}"}`, entier(r[1]));
      put(lignes, `elpis_turns_by_source{window="${fenetre}",source="${source}"}`, entier(r[2]));
    }
    for (const r of await x.valeurs("SELECT status, COUNT(*) FROM usage_events WHERE ts>? GROUP BY status", [
      depuis,
    ]))
      put(lignes, `elpis_turns_by_status{window="${fenetre}",status="${echapper(r[0])}"}`, entier(r[1]));
  }
  lignes.push(
    "# HELP elpis_routine_runs Routine runs per status over the window",
    "# TYPE elpis_routine_runs gauge",
  );
  for (const [fenetre, secondes] of FENETRES)
    for (const r of await x.valeurs(
      "SELECT status, COUNT(*) FROM editor_routine_runs WHERE started_at>? GROUP BY status",
      [maintenant() - secondes],
    ))
      put(lignes, `elpis_routine_runs{window="${fenetre}",status="${echapper(r[0])}"}`, entier(r[1]));
  const vivant = await lastHeartbeatAt(x);
  lignes.push(
    "# HELP elpis_scheduler_last_seen_seconds Age of the last scheduler heartbeat (-1 = never)",
    "# TYPE elpis_scheduler_last_seen_seconds gauge",
  );
  put(lignes, "elpis_scheduler_last_seen_seconds", age(maintenant(), vivant));
  const entretien = await un("SELECT MAX(created_at) FROM metric_events WHERE event_type='maintenance_pass'");
  lignes.push(
    "# HELP elpis_maintenance_last_run_seconds Age of the last upkeep pass (-1 = never)",
    "# TYPE elpis_maintenance_last_run_seconds gauge",
  );
  put(lignes, "elpis_maintenance_last_run_seconds", age(maintenant(), entretien));
  const sautees = await un(
    "SELECT COALESCE(SUM(value),0) FROM metric_events WHERE event_type='scheduler_skip' AND created_at>?",
    [depuis24h],
  );
  lignes.push(
    "# HELP elpis_scheduler_skipped_minutes_24h Cron minutes never evaluated in last 24h",
    "# TYPE elpis_scheduler_skipped_minutes_24h gauge",
  );
  put(lignes, "elpis_scheduler_skipped_minutes_24h", entier(sautees));
}

/** Lignes du serveur LLM ; une santé illisible arrête la section là où Python lèverait. */
function jaugesLlm(h: Dict, lignes: string[]): void {
  lignes.push(
    "# HELP elpis_llm_server_up LLM server reachable",
    "# TYPE elpis_llm_server_up gauge",
    `elpis_llm_server_up ${h["server_reachable"] === true ? 1 : 0}`,
  );
  const kv = Object.hasOwn(h, "kv_cache") ? h["kv_cache"] : {};
  if (kv === null || typeof kv !== "object" || Array.isArray(kv)) throw new Error("kv_cache illisible");
  const k = kv as Dict;
  const total = Object.hasOwn(k, "total") ? k["total"] : 0;
  if (typeof total !== "number" || !Number.isFinite(total) || !(total > 0)) return;
  lignes.push("# HELP elpis_kv_cache_used KV cache slots used", "# TYPE elpis_kv_cache_used gauge");
  const used = storedFigure(k["used"], "kv cache used");
  if (used === undefined) throw new Error("kv_cache.used illisible");
  lignes.push(`elpis_kv_cache_used ${used}`);
  lignes.push(
    "# HELP elpis_kv_cache_total KV cache slots total",
    "# TYPE elpis_kv_cache_total gauge",
    `elpis_kv_cache_total ${total}`,
  );
}

/** `api_admin_metrics_prometheus` : texte d'exposition ; une erreur de base devient une ligne `# Error`, le reste est toujours écrit. */
export async function textePrometheus(s: SourcesPrometheus): Promise<string> {
  const lignes = ["# HELP elpis_up Application is running", "# TYPE elpis_up gauge", "elpis_up 1"];
  try {
    await jaugesBase(s.base, lignes);
  } catch (e) {
    lignes.push(`# Error: ${e instanceof Error ? e.message : String(e)}`);
  }
  lignes.push("# HELP elpis_cpu_percent CPU usage percent", "# TYPE elpis_cpu_percent gauge");
  lignes.push(`elpis_cpu_percent ${String(s.cpuPourcent())}`);
  const memoire = s.systeme.virtualMemory();
  lignes.push("# HELP elpis_memory_used_bytes Memory used in bytes", "# TYPE elpis_memory_used_bytes gauge");
  lignes.push(`elpis_memory_used_bytes ${memoire.used}`);
  lignes.push(
    "# HELP elpis_memory_total_bytes Total memory in bytes",
    "# TYPE elpis_memory_total_bytes gauge",
  );
  lignes.push(`elpis_memory_total_bytes ${memoire.total}`);
  const disque = s.systeme.diskUsage("/");
  lignes.push("# HELP elpis_disk_used_bytes Disk used in bytes", "# TYPE elpis_disk_used_bytes gauge");
  lignes.push(`elpis_disk_used_bytes ${disque.used}`);
  lignes.push("# HELP elpis_disk_total_bytes Disk total in bytes", "# TYPE elpis_disk_total_bytes gauge");
  lignes.push(`elpis_disk_total_bytes ${disque.total}`);
  lignes.push("# HELP elpis_proc Per-process resource & app counters (live)", "# TYPE elpis_proc gauge");
  for (const [nom, accesseur] of s.echantillons) {
    const valeur = bestEffort(`[observability] prometheus sample ${nom}`, () => Number(accesseur()));
    if (valeur === undefined) continue;
    lignes.push(`elpis_proc{metric="${nom}",pid="${s.pid}"} ${String(valeur)}`);
  }
  const sante = await bestEffort("[observability] prometheus llm health", s.santeLlm, () => true);
  if (sante !== undefined)
    bestEffort("[observability] prometheus llm gauges", () => jaugesLlm(sante, lignes));
  return lignes.join("\n") + "\n";
}
