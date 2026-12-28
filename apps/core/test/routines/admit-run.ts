// SPDX-License-Identifier: MIT
/** apps/core/test/routines/admit-run.ts — a run admitted without the queue, for the tests that need one: its id, or `null` when refused. */
import type { Base } from "@elpis/db";

import { admitOrQueueRun } from "../../src/routines/store";

export async function admitRun(
  base: Base,
  routineId: number,
  ownerUserId: number,
  a: { trigger: string; cap: number; workerBootId: string; freshAfterS?: number },
): Promise<number | null> {
  // No freshness: no run counts as live, only the cap refuses.
  const r = await admitOrQueueRun(base, routineId, ownerUserId, {
    freshAfterS: -1,
    ...a,
    queueWhenFull: false,
  });
  return "id" in r ? r.id : null;
}
