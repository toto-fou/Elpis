// SPDX-License-Identifier: MIT
/** apps/core/src/observability/sampler.ts — sample of the process stored every 5 min: one `proc_sample` row holding its gauges. */
import { existsSync, statSync } from "node:fs";

import { errorMessage, fixedText } from "@elpis/common";
import { config } from "@elpis/config";
import { jsonGetParamNum } from "@elpis/db";
import type { Executeur } from "@elpis/db";

import { journal } from "../journal";
import { arreterSuiviBoucle, latenceBoucle, suivreBoucle } from "./boucle";
import type { LatenceBoucle } from "./boucle";
import { storedAmount } from "./figures-schema";
import { logMetric } from "./metriques-evenements";
import { openFiles, processStatus } from "./sondes";

const log = journal("metrics");

const SAMPLE_INTERVAL_SECONDS = 300;
const PROC_SAMPLE_EVENT = "proc_sample";
const MB = 1024 * 1024;

/** Counters of the application, set by the parts that hold them; a missing one is left out of the sample. */
interface ProcessCounters {
  chatTasks?: () => number;
  terminals?: () => number;
  /** Clients of the `system_events` streams. */
  sseClients?: () => number;
  backgroundTasks?: () => number;
  routines?: () => number;
  /** The scheduler leads and runs. */
  schedulerAlive?: () => boolean;
}

const counters: Record<string, (() => number | boolean) | undefined> = {};

export function setProcessCounter<K extends keyof ProcessCounters>(
  name: K,
  read: ProcessCounters[K] | null,
): void {
  counters[name] = read ?? undefined;
}

function counter(name: keyof ProcessCounters): number {
  const read = counters[name];
  if (read === undefined) throw new Error(`${name} unavailable`);
  return Number(read());
}

/** Size of the -wal file in MB, 0 without one. */
function walMb(): number {
  const wal = `${config.DB_PATH}-wal`;
  return existsSync(wal) ? Number(fixedText(statSync(wal).size / MB, 2)) : 0;
}

function loopLatency(): LatenceBoucle {
  const latency = latenceBoucle();
  if (latency === null) throw new Error("event loop latency not measured");
  return latency;
}

export type ProcessGauges = readonly (readonly [string, () => number])[];
/** Gauges of a stored sample, some of which wait for the base. */
export type SampledGauges = readonly (readonly [string, () => number | Promise<number>])[];

/** Gauges of this process, in fixed order. */
export function processGauges(): ProcessGauges {
  return [
    ["proc_active_chat_tasks", () => counter("chatTasks")],
    ["proc_pty_terminals", () => counter("terminals")],
    ["proc_sse_clients", () => counter("sseClients")],
    ["proc_bg_tasks", () => counter("backgroundTasks")],
    ["proc_routine_tasks", () => counter("routines")],
    ["proc_rss_mb", () => Number(fixedText(processStatus("VmRSS") / 1024, 1))],
    ["proc_num_fds", openFiles],
    ["proc_num_threads", () => processStatus("Threads")],
    ["proc_sqlite_wal_mb", walMb],
    ["proc_scheduler_alive", () => counter("schedulerAlive")],
    ["proc_event_loop_p99_ms", () => Number(fixedText(loopLatency().p99_ms, 1))],
    ["proc_event_loop_max_ms", () => Number(fixedText(loopLatency().max_ms, 1))],
  ];
}

/** Stores the gauges in one row that names the process, and returns them; one that fails is left out. */
export async function sampleOnce(
  x: Executeur,
  gauges: SampledGauges = processGauges(),
  pid: number = process.pid,
): Promise<Record<string, number>> {
  const sample: Record<string, number> = {};
  for (const [name, read] of gauges) {
    try {
      sample[name] = Number(await read());
    } catch (e) {
      log.debug(`[PROC_SAMPLER] ${name} unavailable: ${errorMessage(e)}`);
    }
  }
  if (!Object.keys(sample).length) return sample;
  const finite = Object.entries(sample).filter(([, v]) => Number.isFinite(v));
  await logMetric(x, PROC_SAMPLE_EVENT, 1.0, { pid, ...Object.fromEntries(finite) });
  return sample;
}

/** Date of the last sample where a gauge was above 0, 0 when there is none; the gauges once had a row each. */
export async function lastHeartbeatAt(x: Executeur, gauge = "proc_scheduler_alive"): Promise<number> {
  const [row] = await x.valeurs(
    `SELECT MAX(ts) FROM (
              SELECT created_at AS ts FROM metric_events
                WHERE event_type=? AND value>0
              UNION ALL
              SELECT created_at AS ts FROM metric_events
                WHERE event_type='${PROC_SAMPLE_EVENT}'
                  AND ${jsonGetParamNum("tags_json", x.dialecte)} > 0
            ) AS t`,
    [gauge, gauge],
  );
  return storedAmount(row?.[0], "heartbeat");
}

/** Takes a sample every five minutes; its timer does not hold the process. */
export class Sampler {
  private timer: NodeJS.Timeout | null = null;
  private readonly x: Executeur;
  private readonly gauges: SampledGauges;
  private readonly track: (sample: Promise<unknown>) => void;

  /** `track`: the end of the process waits for the sample in flight before it closes the base. */
  constructor(
    x: Executeur,
    gauges: SampledGauges = processGauges(),
    track: (sample: Promise<unknown>) => void = () => undefined,
  ) {
    this.x = x;
    this.gauges = gauges;
    this.track = track;
  }

  get active(): boolean {
    return this.timer !== null;
  }

  start(everyMs = SAMPLE_INTERVAL_SECONDS * 1000): void {
    if (this.timer !== null) return;
    suivreBoucle();
    this.timer = setInterval(() => {
      this.track(
        sampleOnce(this.x, this.gauges).catch((e: unknown) =>
          log.warn(`[PROC_SAMPLER] loop error: ${errorMessage(e)}`),
        ),
      );
    }, everyMs);
    this.timer.unref();
    log.info(`[PROC_SAMPLER] started (interval=${Math.round(everyMs / 1000)}s, pid=${process.pid})`);
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    arreterSuiviBoucle();
  }
}
