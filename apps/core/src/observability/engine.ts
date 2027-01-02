// SPDX-License-Identifier: MIT
/** apps/core/src/observability/engine.ts — metrics engine in the lifecycle of the process: stored samples, last ten minutes in memory, application counters. */
import path from "node:path";

import { config } from "@elpis/config";
import { dbInfo } from "@elpis/db";
import type { Base } from "@elpis/db";

import { memoKey } from "../core-module";
import type { CoreModule } from "../core-module";
import type { CycleDeVie } from "../cycle";
import type { Evenements } from "../events";
import type { ModeApp } from "../mode";
import { runningSandboxes } from "../sandbox";
import { storedCount } from "./figures-schema";
import { machineHistory } from "./live";
import { processGauges, Sampler, setProcessCounter } from "./sampler";
import type { SampledGauges } from "./sampler";
import { diskUsage, virtualMemory } from "./sondes";

const MB = 1024 * 1024;
const SAMPLED_S = 300;

export interface MetricsEngine {
  readonly sampler: Sampler;
  /** Last ten minutes of the machine, read by the console. */
  readonly machine: ReturnType<typeof machineHistory> | null;
}

/** The disk that holds the data. */
export const dataDisk = () => diskUsage(path.dirname(config.DB_PATH));

/** The sandboxes at work and their memory, asked to the tool host once per sample. */
function sandboxGauges(base: Base): SampledGauges {
  let reading: ReturnType<typeof runningSandboxes> = Promise.resolve(null);
  return [
    ["sandboxes", async () => (await (reading = runningSandboxes(base)))?.count ?? NaN],
    ["sandboxes_memory_mb", async () => (await reading)?.memoryMb ?? NaN],
  ];
}

/** What the console adds to its samples: the machine, the base and what it holds. */
function machineGauges(base: Base, machine: ReturnType<typeof machineHistory>): SampledGauges {
  const count = async (sql: string): Promise<number> => storedCount((await base.valeurs(sql))[0]?.[0]);
  const cpu = (): number[] => machine.last("cpu", SAMPLED_S);
  return [
    ["host_cpu", () => cpu().reduce((sum, v) => sum + v, 0) / cpu().length],
    ["host_cpu_max", () => Math.max(...cpu())],
    ["host_memory_mb", () => virtualMemory().used / MB],
    ["host_disk_mb", () => dataDisk().used / MB],
    [
      "database_mb",
      async () =>
        ((await dbInfo(base, { location: "", cheminSqlite: config.DB_PATH })).size_bytes ?? NaN) / MB,
    ],
    ["chats_active", () => count("SELECT COUNT(*) FROM chats WHERE archived = 0")],
    ["messages_kept", () => count("SELECT COUNT(*) FROM metric_events WHERE event_type = 'message_sent'")],
    ...sandboxGauges(base),
  ];
}

/** Starts the timers of the engine with the process and stops them as soon as its end is announced; none of them holds it. */
export function startMetricsEngine(o: {
  mode: ModeApp;
  base: Base;
  cycle: CycleDeVie;
  events: Evenements;
}): MetricsEngine {
  const { cycle, events } = o;
  setProcessCounter("sseClients", () => events.systemEvents.nombreClients);
  setProcessCounter("backgroundTasks", () => cycle.nombreTachesFond);
  const machine = o.mode === "admin" ? machineHistory() : null;
  const gauges = [...processGauges(), ...(machine ? machineGauges(o.base, machine) : [])];
  const sampler = new Sampler(o.base, gauges, (sample) => cycle.suivre("process sample", sample));
  machine?.follow(cycle);
  const stop = (): void => sampler.stop();
  cycle.auDemarrage("process sampler", () => {
    if (!cycle.arretEnCours) sampler.start();
  });
  cycle.signalArret.addEventListener("abort", stop, { once: true });
  cycle.alArret("metrics engine", stop);
  return { sampler, machine };
}

/** The metrics engine of the process, read by the metrics page of the console. */
export const METRICS_ENGINE = memoKey<MetricsEngine>("metrics-engine");

export const module: CoreModule = {
  name: "metrics-engine",
  wire: {
    bus: (ctx) =>
      ctx.provide(
        METRICS_ENGINE,
        startMetricsEngine({
          mode: ctx.mode,
          base: ctx.base,
          cycle: ctx.cycle,
          events: ctx.events,
        }),
      ),
  },
};
