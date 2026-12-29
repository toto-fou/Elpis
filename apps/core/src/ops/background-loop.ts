// SPDX-License-Identifier: MIT
/** apps/core/src/ops/background-loop.ts — a periodic loop of main: one turn per tick in the elected process, until the process stops. */
import { setTimeout as sleep } from "node:timers/promises";

import { estErreurAnnulation } from "@elpis/common";
import type { Base } from "@elpis/db";

import type { Journal } from "../journal";

export interface LoopDependencies {
  readonly base: Base;
  readonly journal: Journal;
  readonly stop: AbortSignal;
  /** Election of the process at work; default: this process. */
  readonly leader?: () => boolean | Promise<boolean>;
  readonly tickMs?: number;
}

/** Waits a tick then runs `turn`, over and over; an error is logged under `label` without stopping the loop. */
export async function backgroundLoop(
  deps: LoopDependencies,
  label: string,
  tickMs: number,
  turn: () => Promise<unknown>,
): Promise<void> {
  for (;;) {
    try {
      await sleep(deps.tickMs ?? tickMs, undefined, { signal: deps.stop });
    } catch (e) {
      if (deps.stop.aborted || estErreurAnnulation(e)) return;
      throw e;
    }
    try {
      if (deps.leader && !(await deps.leader())) continue;
      await turn();
    } catch (e) {
      deps.journal.warn(`[${label}] loop error: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}
