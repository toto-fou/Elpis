// SPDX-License-Identifier: MIT
/** apps/core/src/ops/http-routes.ts — familles d'administration (2/2) et d'exploitation pour `composer`, et tâches de fond d'exploitation de main. */
import type { Base } from "@elpis/db";
import { balayerVerrousPerimes } from "@elpis/locks";

import { pruneActionCache } from "../bureau";
import type { CycleDeVie } from "../cycle";
import type { Evenements } from "../events";
import { sweepOrphans } from "../images/magasin";
import type { Journal } from "../journal";
import { cheminExecution } from "../llm/acces-moteurs";
import { detectLlamaCapabilities } from "../llm/capacites";
import { sonderAuDemarrage } from "../llm/sonde-moteur";
import type { ContexteMetriques } from "../observability/fournisseurs/base";
import { purgeToolCallMetrics } from "../observability/outils-metriques";
import { generateAndStoreDailyDigest, purgeDailyReports } from "../observability/rapports";
import { purgeUsageEvents } from "../observability/usage-registre";
import { demarrerEntretien, inscrireDigest, inscrirePurge, purgeSessionMessages } from "./entretien";
import { activeGenerations, lireGenerationsMain, redemarrerMainPuisSoi } from "./redemarrage";
import { demarrerSauvegardes } from "./sauvegarde-distante";
import type { Famille } from "../routes";
import { purgeRoutineRuns, purgeWebhookDeliveries } from "../routines/magasin";
import { meneur } from "../routines/meneur";
import { purgerJournalSecurite } from "../audit-log/retention";
import { creerFamilleAdminAudit } from "../admin/routes-audit";
import { creerFamilleAdminBase } from "../admin/routes-base";
import { creerFamilleAdminCycle } from "../admin/routes-cycle";
import { creerFamilleAdminRuns } from "../admin/routes-runs";
import { creerFamilleSauvegarde } from "../admin/routes-sauvegarde";
import { creerFamilleAdminSkins } from "../admin/routes-skins";
import type { CoreModule } from "../core-module";
import { metricsEngine } from "../observability/routes";

export interface DependancesExploitation {
  readonly base: Base;
  readonly cycle: CycleDeVie;
  readonly journal: Journal;
  readonly evenements: Evenements;
  /** Contexte du moteur de métriques (B1-32) pour le digest quotidien ; absent, le digest est sauté. */
  readonly contexteMetriques?: ContexteMetriques;
}

/** `try_acquire_cron_lock` : le leader unique du process (planificateur des routines) ; sans lui, ce process. */
function estMeneur(): Promise<boolean> {
  return meneur()?.essayer() ?? Promise.resolve(true);
}

/** Purges, balayages et digest de l'entretien quotidien (le dossier des bacs est balayé par l'hôte d'outils) ; `metric_events` reste à `nettoyerAuDemarrage` (B1-32). */
function inscrirePurges(base: Base, journal: Journal, contexte: ContexteMetriques | undefined): void {
  inscrirePurge("usage_events", (jours) => purgeUsageEvents(base, jours));
  inscrirePurge("tool_call_metrics", (jours) => purgeToolCallMetrics(base, jours));
  inscrirePurge("daily_reports", (jours) => purgeDailyReports(base, jours));
  inscrirePurge("session_messages", (jours) => purgeSessionMessages(base, jours, journal));
  inscrireDigest(contexte ? () => generateAndStoreDailyDigest(base, contexte) : null);
  inscrirePurge("routine_runs", (jours) => purgeRoutineRuns(base, jours));
  inscrirePurge("webhook_deliveries", () => purgeWebhookDeliveries(base));
  inscrirePurge("action_cache", () => pruneActionCache(base));
  inscrirePurge("generated_images", () => sweepOrphans(base));
  inscrirePurge("stale_locks", () =>
    balayerVerrousPerimes([cheminExecution("chat_locks", "ELPIS_CHAT_LOCK_DIR", "/tmp/elpis_chat_locks")]),
  );
  inscrirePurge("audit_files", async () => (await purgerJournalSecurite({ journal })).supprimes);
}

export function creerFamillesExploitation(dep: DependancesExploitation): Famille[] {
  const journal = dep.journal.child({ domaine: "admin" });
  const versMain = dep.evenements.versMain;
  const generations = versMain ? () => lireGenerationsMain(versMain) : activeGenerations;
  dep.cycle.auDemarrage("détection des capacités llama", () => detectLlamaCapabilities(3.0), {
    arrierePlan: true,
  });
  dep.cycle.auDemarrage("sonde du moteur d'inférence", () => sonderAuDemarrage(), {
    modes: ["main"],
    arrierePlan: true,
  });
  inscrirePurges(dep.base, dep.journal.child({ domaine: "maintenance" }), dep.contexteMetriques);
  demarrerEntretien(dep.cycle, dep.base, dep.journal.child({ domaine: "maintenance" }), estMeneur);
  demarrerSauvegardes(dep.cycle, dep.base, dep.journal.child({ domaine: "backup" }), estMeneur);
  return [
    creerFamilleAdminCycle({
      base: dep.base,
      cycle: dep.cycle,
      journal,
      systemEvents: dep.evenements.systemEvents,
      generations,
      ...(versMain ? { jetonMain: versMain.jeton } : {}),
    }),
    creerFamilleAdminSkins(),
    creerFamilleAdminAudit({ journal }),
    creerFamilleAdminRuns({ base: dep.base }),
    creerFamilleSauvegarde({ base: dep.base, journal }),
    creerFamilleAdminBase({
      base: dep.base,
      journal,
      generations,
      recharger: () =>
        redemarrerMainPuisSoi(
          {
            cycle: dep.cycle,
            journal,
            diffuserPartout: (m) => dep.evenements.diffuserPartout(m),
            generations,
            ...(versMain ? { jetonMain: versMain.jeton } : {}),
          },
          "Le serveur redémarre sur sa nouvelle base de données. Reconnexion automatique...",
          "database",
        ),
    }),
  ];
}

export const module: CoreModule = {
  name: "operations",
  routes: (ctx) =>
    creerFamillesExploitation({
      base: ctx.base,
      cycle: ctx.cycle,
      journal: ctx.journal,
      evenements: ctx.events,
      contexteMetriques: metricsEngine(ctx).contexte,
    }),
};
