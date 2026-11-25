// SPDX-License-Identifier: MIT
/** apps/core/src/observabilite/journal-feed.ts — module feeding the recent-logs history of the system events stream. */
import type { CoreModule } from "../core-module";
import { brancherHistoriqueJournal } from "./journal-acces";

/** Recent log lines of the process feed the system events stream; wired before the engines that log. */
export const module: CoreModule = {
  name: "journal-feed",
  wire: {
    jobs: (ctx) =>
      brancherHistoriqueJournal((niveau, message, date) =>
        ctx.evenements.systemEvents.noterLigneJournal(niveau, message, date),
      ),
  },
};
