// SPDX-License-Identifier: MIT
/** apps/toolhost/src/files/entretien.ts — maintenance of the sandboxes served by this host (toolhost/app.py `_sweep_loop`): abandoned upload tmp files, expired write locks and the Office preview cache pruned every 6 h, never blocking. */
import { balayerPartsOrphelines } from "@elpis/sandbox";
import { dormirMs, errorMessage, estErreurAnnulation } from "@elpis/common";
import { locksBase } from ".";
import { balayerVerrousPerimes } from "@elpis/locks";

import type { Journal } from "../journal";
import { pruneCache } from "../office/previews/prune";

const PERIODE_BALAYAGE_MS = 6 * 3600 * 1000;

/** One sweep of the pass: what it removes (for the log) and the function that does it. */
interface Balayage {
  readonly quoi: string;
  readonly balayer: () => Promise<number>;
}

/** Sweeps of the sandboxes directory, which only this host writes. */
export const BALAYAGES: readonly Balayage[] = [
  { quoi: "abandoned upload tmp files", balayer: () => balayerPartsOrphelines() },
  {
    quoi: "outdated write locks",
    balayer: () => {
      const base = locksBase();
      return balayerVerrousPerimes(base === null ? [] : [base]);
    },
  },
  {
    quoi: "entries of the Office preview cache",
    balayer: () => pruneCache(),
  },
];

/** `_sweep_loop`: one pass at startup then every 6 h, until shutdown; a failure of one sweep stops neither the others nor the loop. */
export async function boucleBalayage(
  journal: Journal,
  arret: AbortSignal,
  balayages: readonly Balayage[] = BALAYAGES,
): Promise<void> {
  while (!arret.aborted) {
    for (const b of balayages) {
      try {
        const n = await b.balayer();
        if (n) journal.info(`[toolhost] ${n} ${b.quoi} deleted`);
      } catch (e) {
        journal.debug(`[toolhost] sweep of ${b.quoi} failed: ${errorMessage(e)}`);
      }
    }
    try {
      await dormirMs(PERIODE_BALAYAGE_MS, arret);
    } catch (e) {
      if (!arret.aborted && !estErreurAnnulation(e))
        journal.warn(`[toolhost] sweep loop stopped: ${e instanceof Error ? e.name : "error"}`);
      return;
    }
  }
}
