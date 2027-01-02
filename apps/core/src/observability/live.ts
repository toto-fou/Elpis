// SPDX-License-Identifier: MIT
/** apps/core/src/observability/live.ts — the last ten minutes of a process and of its machine: gauges read every 5 s and kept in memory. */
import { bestEffort } from "@elpis/common";

import type { CycleDeVie } from "../cycle";
import { diskIoCounters, MesureCpu, virtualMemory } from "./sondes";

export const LIVE_STEP_S = 5;
/** Where the console reads the ten minutes of the chat process. */
export const CHAT_LIVE_PATH = "/api/internal/live";
/** When this process started. */
export const STARTED_AT = Date.now() / 1000 - process.uptime();
const POINTS = 120;
const MB = 1024 * 1024;

type Points<K extends string> = Record<K, (number | null)[]>;

/** A gauge that cannot be read leaves a hole. */
export class LiveHistory<K extends string> {
  private readonly gauges: readonly (readonly [K, () => number])[];
  private readonly points: Points<K>;

  constructor(gauges: Readonly<Record<K, () => number>>) {
    this.gauges = Object.entries(gauges) as [K, () => number][];
    this.points = Object.fromEntries(this.gauges.map(([name]) => [name, []])) as unknown as Points<K>;
  }

  /** Reads from the start of the process to its stop, which the timer never delays. */
  follow(cycle: CycleDeVie): void {
    let timer: NodeJS.Timeout | undefined;
    const stop = (): void => clearInterval(timer);
    cycle.auDemarrage("live history", () => {
      if (cycle.arretEnCours) return;
      this.take();
      timer = setInterval(() => this.take(), LIVE_STEP_S * 1000).unref();
    });
    cycle.signalArret.addEventListener("abort", stop, { once: true });
  }

  take(): void {
    for (const [name, gauge] of this.gauges) {
      const points = this.points[name];
      points.push(bestEffort(`[metrics] live gauge ${name}`, gauge) ?? null);
      if (points.length > POINTS) points.shift();
    }
  }

  read(): Points<K> {
    return this.points;
  }

  /** What was read over the last seconds. */
  last(name: K, seconds: number): number[] {
    return this.points[name].slice(-seconds / LIVE_STEP_S).filter((v) => v !== null);
  }
}

/** Growth of a counter per second since its previous reading. */
function rate(read: () => number): () => number {
  let before: { at: number; value: number } | null = null;
  return () => {
    const now = { at: performance.now() / 1000, value: read() };
    const grown = before === null ? 0 : (now.value - before.value) / (now.at - before.at);
    before = now;
    return Math.max(0, grown);
  };
}

function diskMegabytes(way: "read_bytes" | "write_bytes"): number {
  const counters = diskIoCounters();
  if (counters === null) throw new Error("no disk to read");
  return counters[way] / MB;
}

/** The machine, read by the console. */
export function machineHistory() {
  const cpu = new MesureCpu();
  return new LiveHistory({
    cpu: () => cpu.pourcentage(),
    memory: () => virtualMemory().used / MB,
    disk_read: rate(() => diskMegabytes("read_bytes")),
    disk_write: rate(() => diskMegabytes("write_bytes")),
  });
}
