// SPDX-License-Identifier: MIT
/** apps/core/src/ops/background.ts — operations the chat process runs on its own: engine probe, purges of the daily maintenance, remote backups. */
import { config } from "@elpis/config";
import type { Base } from "@elpis/db";
import { balayerVerrousPerimes } from "@elpis/locks";

import { pruneActionCache } from "../bureau";
import type { CoreModule } from "../core-module";
import { sweepOrphans } from "../images/magasin";
import type { Journal } from "../journal";
import { cheminExecution } from "../llm/acces-moteurs";
import { sonderAuDemarrage } from "../llm/sonde-moteur";
import { purgeToolCallMetrics } from "../observability/outils-metriques";
import { purgeUsageEvents } from "../observability/usage-registre";
import { boucleEntretien, inscrirePurge, purgeSessionMessages } from "./entretien";
import { backupLoop } from "./remote-backup";
import { purgeRoutineRuns, purgeWebhookDeliveries } from "../routines/store";
import { processLeader } from "../routines/leader";
import { purgerJournalSecurite } from "../audit-log/retention";

/** `try_acquire_cron_lock` : le leader unique du process (planificateur des routines) ; sans lui, ce process. */
function estMeneur(): Promise<boolean> {
  return processLeader()?.tryAcquire() ?? Promise.resolve(true);
}

/** Purges et balayages de l'entretien quotidien (le dossier des bacs est balayé par l'hôte d'outils) ; `metric_events` reste à `nettoyerAuDemarrage` (B1-32). */
function inscrirePurges(base: Base, journal: Journal): void {
  inscrirePurge("usage_events", (jours) => purgeUsageEvents(base, jours));
  inscrirePurge("tool_call_metrics", (jours) => purgeToolCallMetrics(base, jours));
  inscrirePurge("session_messages", (jours) => purgeSessionMessages(base, jours, journal));
  inscrirePurge("routine_runs", (jours) => purgeRoutineRuns(base, jours));
  inscrirePurge("webhook_deliveries", () => purgeWebhookDeliveries(base));
  inscrirePurge("action_cache", () => pruneActionCache(base));
  inscrirePurge("generated_images", () => sweepOrphans(base));
  inscrirePurge("stale_locks", () =>
    balayerVerrousPerimes([cheminExecution("chat_locks", "ELPIS_CHAT_LOCK_DIR", "/tmp/elpis_chat_locks")]),
  );
  inscrirePurge("audit_files", async () => (await purgerJournalSecurite({ journal })).supprimes);
}

/** Engine probe, daily purges and remote backups, led by one process across the instance. */
export const module: CoreModule = {
  name: "background-operations",
  wire: {
    jobs: ({ cycle, base, journal }) => {
      const maintenance = journal.child({ domaine: "maintenance" });
      cycle.auDemarrage("inference engine probe", () => sonderAuDemarrage(), { arrierePlan: true });
      inscrirePurges(base, maintenance);
      cycle.auDemarrage(
        "daily maintenance",
        () => {
          maintenance.info(
            `[maintenance] maintenance scheduler started (daily hour=${config.MAINTENANCE_HOUR}h).`,
          );
          return boucleEntretien({ base, journal: maintenance, stop: cycle.signalArret, leader: estMeneur });
        },
        { arrierePlan: true },
      );
      const backup = journal.child({ domaine: "backup" });
      cycle.auDemarrage(
        "remote backup",
        () => {
          backup.info("[backup] remote backup scheduler started.");
          return backupLoop({ base, journal: backup, stop: cycle.signalArret, leader: estMeneur });
        },
        { arrierePlan: true },
      );
    },
  },
};
