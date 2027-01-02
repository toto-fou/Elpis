// SPDX-License-Identifier: MIT
/** apps/core/src/observability/prometheus.ts — Prometheus exposition of `/api/admin/metrics/prometheus`: gauges of the database, of the usage per window, of the system, of the process and of the LLM server. */
import { bestEffort, errorMessage, estDict, fixedText, isAscii, safeSlice } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { jsonGet, localPartInt } from "@elpis/db";
import type { Dialecte, Executeur, Valeur } from "@elpis/db";
import { egauxEnTempsConstant } from "@elpis/security";

import { storedFigure, storedLabel } from "./figures-schema";
import { businessHours } from "./period";
import { lastHeartbeatAt } from "./sampler";
import type { ProcessGauges } from "./sampler";
import type { MemoireVirtuelle, UsageDisque } from "./sondes";

const WINDOWS: readonly (readonly [string, number])[] = [
  ["1d", 86400],
  ["7d", 7 * 86400],
  ["30d", 30 * 86400],
];

/** Whether the token shown (`Authorization: Bearer …`, else `?token=`) is the scrape token: compared in constant time, never logged. */
export function scrapeAllowed(token: string, authorization: string, queryToken: string | undefined): boolean {
  const bearer = /^bearer /iu.test(authorization) ? authorization.slice(7).trim() : "";
  const shown = bearer || (queryToken ?? "").trim();
  if (!token || !shown || !isAscii(token) || !isAscii(shown)) return false;
  return egauxEnTempsConstant(Buffer.from(token), Buffer.from(shown));
}

/** Value of a label on one line: no backslash nor quote, control characters turned into spaces, `unknown` when empty, 120 characters at most. */
function labelValue(v: unknown): string {
  return safeSlice(
    storedLabel(v, "unknown")
      .replaceAll("\\", "")
      .replaceAll('"', "")
      // eslint-disable-next-line no-control-regex -- line ends and control characters taken out of a label
      .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/gu, " "),
    0,
    120,
  );
}

/** A cell as the text of a sample: `0` for a null cell, the integer part of a figure, `null` when the cell does not read (no sample is written). */
function wholeNumber(v: unknown): string | null {
  if (v === null || v === undefined) return "0";
  const n = storedFigure(v, "scrape count");
  return n === undefined ? null : String(Math.trunc(n) || 0);
}

/** `round(x, n)` of a cell: `0` for a null or zero cell, `null` when the cell does not read. */
function rounded(v: unknown, n: number): string | null {
  if (v === null || v === undefined) return "0";
  const x = storedFigure(v, "scrape average");
  return x === undefined ? null : x === 0 ? "0" : String(Number(fixedText(x, n)));
}

/** Age (s) of a timestamp rounded to 0.1: `-1` when there is none (null or 0), `null` when the cell does not read. */
function age(when: unknown): string | null {
  if (when === null || when === undefined) return "-1";
  const t = storedFigure(when, "scrape timestamp");
  return t === undefined ? null : t === 0 ? "-1" : String(Number(fixedText(Date.now() / 1000 - t, 1)));
}

/** One sample line, written only when its value reads. */
function put(lines: string[], series: string, value: string | null): void {
  if (value !== null) lines.push(`${series} ${value}`);
}

function declare(lines: string[], name: string, help: string): void {
  lines.push(`# HELP ${name} ${help}`, `# TYPE ${name} gauge`);
}

/** Condition on `ts` outside the office hours, on the clock of the server. */
function outsideOfficeHours(d: Dialecte): string {
  const { start, end, days } = businessHours();
  const hour = localPartInt("%H", "ts", d);
  const inDays = `${localPartInt("%w", "ts", d)} IN (${days.map((day) => day % 7).join(",")})`;
  return `NOT (${hour} >= ${start} AND ${hour} < ${end} AND ${inDays})`;
}

interface ScrapeSources {
  readonly base: Executeur;
  /** CPU load in percent, memory and disk of the machine. */
  readonly machine: { cpu: number; memory: MemoireVirtuelle; disk: UsageDisque };
  readonly gauges: ProcessGauges;
  readonly pid: number;
  readonly llmHealth: () => Promise<Dict>;
}

async function baseGauges(x: Executeur, lines: string[]): Promise<void> {
  const one = async (sql: string, params: Valeur[] = []): Promise<unknown> =>
    ((await x.valeurs(sql, params))[0] ?? [])[0];
  const ago = (seconds: number): number => Date.now() / 1000 - seconds;
  const gauge = (name: string, help: string, value: string | null): void => {
    declare(lines, name, help);
    put(lines, name, value);
  };
  const events = (type: string, figure: string, since: number): Promise<unknown> =>
    one(`SELECT ${figure} FROM metric_events WHERE event_type='${type}' AND created_at>?`, [ago(since)]);

  gauge("elpis_users_total", "Total registered users", wholeNumber(await one("SELECT COUNT(*) FROM users")));
  const active = await one("SELECT COUNT(*) FROM chats WHERE archived=0");
  gauge("elpis_chats_active", "Total active chats", wholeNumber(active));
  const role = jsonGet("tags_json", "role", x.dialecte);
  const messages = await one(
    `SELECT COUNT(*) FROM metric_events WHERE event_type='message_sent' AND ${role} = 'assistant'`,
  );
  gauge("elpis_messages_total", "Total assistant messages", wholeNumber(messages));
  const speed = rounded(await events("write_tps", "AVG(value)", 3600), 2);
  gauge("elpis_avg_tps", "Average tokens per second (1h)", speed);
  const latency = rounded(await events("llm_latency", "AVG(value)", 3600), 3);
  gauge("elpis_avg_latency_seconds", "Average LLM latency in seconds (1h)", latency);
  const calls = wholeNumber(await events("tool_call", "COUNT(*)", 86400));
  gauge("elpis_tool_calls_24h", "Tool calls in last 24 hours", calls);

  declare(lines, "elpis_tokens_total", "Tokens consumed over the window");
  declare(lines, "elpis_turns_total", "LLM turns over the window");
  declare(lines, "elpis_tokens_by_model", "Tokens per model over the window");
  declare(lines, "elpis_tokens_by_source", "Tokens per source over the window");
  declare(lines, "elpis_turns_by_source", "LLM turns per source over the window");
  declare(lines, "elpis_turns_by_status", "LLM turns per outcome over the window");
  declare(lines, "elpis_tokens_offhours", "Tokens produced outside business hours");
  const tokens = "COALESCE(SUM(input_tokens+output_tokens),0)";
  const late = `COALESCE(SUM(CASE WHEN ${outsideOfficeHours(x.dialecte)} THEN input_tokens+output_tokens ELSE 0 END),0)`;
  for (const [window, seconds] of WINDOWS) {
    const usage = (figures: string, column?: string): Promise<unknown[][]> =>
      x.valeurs(
        `SELECT ${column ? `${column}, ` : ""}${figures} FROM usage_events WHERE ts>?${column ? ` GROUP BY ${column}` : ""}`,
        [ago(seconds)],
      );
    const [total = [0, 0, 0]] = await usage(`${tokens}, COUNT(*), ${late}`);
    put(lines, `elpis_tokens_total{window="${window}"}`, wholeNumber(total[0]));
    put(lines, `elpis_turns_total{window="${window}"}`, wholeNumber(total[1]));
    put(lines, `elpis_tokens_offhours{window="${window}"}`, wholeNumber(total[2]));
    for (const [model, n] of await usage(tokens, "model"))
      put(lines, `elpis_tokens_by_model{window="${window}",model="${labelValue(model)}"}`, wholeNumber(n));
    for (const [source, n, turns] of await usage(`${tokens}, COUNT(*)`, "source")) {
      const labels = `{window="${window}",source="${labelValue(source)}"}`;
      put(lines, `elpis_tokens_by_source${labels}`, wholeNumber(n));
      put(lines, `elpis_turns_by_source${labels}`, wholeNumber(turns));
    }
    for (const [status, turns] of await usage("COUNT(*)", "status"))
      put(
        lines,
        `elpis_turns_by_status{window="${window}",status="${labelValue(status)}"}`,
        wholeNumber(turns),
      );
  }

  declare(lines, "elpis_routine_runs", "Routine runs per status over the window");
  for (const [window, seconds] of WINDOWS)
    for (const [status, n] of await x.valeurs(
      "SELECT status, COUNT(*) FROM editor_routine_runs WHERE started_at>? GROUP BY status",
      [ago(seconds)],
    ))
      put(lines, `elpis_routine_runs{window="${window}",status="${labelValue(status)}"}`, wholeNumber(n));

  const seen = "elpis_scheduler_last_seen_seconds";
  gauge(seen, "Age of the last scheduler heartbeat (-1 = never)", age(await lastHeartbeatAt(x)));
  const upkeep = await one("SELECT MAX(created_at) FROM metric_events WHERE event_type='maintenance_pass'");
  gauge("elpis_maintenance_last_run_seconds", "Age of the last upkeep pass (-1 = never)", age(upkeep));
  const skipped = wholeNumber(await events("scheduler_skip", "COALESCE(SUM(value),0)", 86400));
  gauge("elpis_scheduler_skipped_minutes_24h", "Cron minutes never evaluated in last 24h", skipped);
}

/** LLM server lines; an unreadable health stops the section by throwing. */
function llmGauges(h: Dict, lines: string[]): void {
  declare(lines, "elpis_llm_server_up", "LLM server reachable");
  lines.push(`elpis_llm_server_up ${h["server_reachable"] === true ? 1 : 0}`);
  const slots = Object.hasOwn(h, "kv_cache") ? h["kv_cache"] : {};
  if (!estDict(slots)) throw new Error("kv_cache unreadable");
  const total = Object.hasOwn(slots, "total") ? slots["total"] : 0;
  if (typeof total !== "number" || !Number.isFinite(total) || !(total > 0)) return;
  declare(lines, "elpis_kv_cache_used", "KV cache slots used");
  const used = storedFigure(slots["used"], "kv cache used");
  if (used === undefined) throw new Error("kv_cache.used unreadable");
  lines.push(`elpis_kv_cache_used ${used}`);
  declare(lines, "elpis_kv_cache_total", "KV cache slots total");
  lines.push(`elpis_kv_cache_total ${total}`);
}

/** Text of a scrape; a base that fails becomes an `# Error` line, the rest is always written. */
export async function prometheusText(s: ScrapeSources): Promise<string> {
  const lines: string[] = [];
  const gauge = (name: string, help: string, value: number): void => {
    declare(lines, name, help);
    lines.push(`${name} ${value}`);
  };
  gauge("elpis_up", "Application is running", 1);
  try {
    await baseGauges(s.base, lines);
  } catch (e) {
    lines.push(`# Error: ${errorMessage(e)}`);
  }
  const { cpu, memory, disk } = s.machine;
  gauge("elpis_cpu_percent", "CPU usage percent", cpu);
  gauge("elpis_memory_used_bytes", "Memory used in bytes", memory.used);
  gauge("elpis_memory_total_bytes", "Total memory in bytes", memory.total);
  gauge("elpis_disk_used_bytes", "Disk used in bytes", disk.used);
  gauge("elpis_disk_total_bytes", "Disk total in bytes", disk.total);
  declare(lines, "elpis_proc", "Per-process resource & app counters (live)");
  for (const [name, read] of s.gauges) {
    const value = bestEffort(`[observability] prometheus sample ${name}`, () => Number(read()));
    if (value !== undefined) lines.push(`elpis_proc{metric="${name}",pid="${s.pid}"} ${value}`);
  }
  const health = await bestEffort("[observability] prometheus llm health", s.llmHealth, () => true);
  if (health !== undefined)
    bestEffort("[observability] prometheus llm gauges", () => llmGauges(health, lines));
  return lines.join("\n") + "\n";
}
