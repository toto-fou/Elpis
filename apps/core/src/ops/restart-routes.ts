// SPDX-License-Identifier: MIT
/** apps/core/src/ops/restart-routes.ts — internal channel of a restart: `restart-self` in both processes, running generations of the chat. */
import { warnThrottled } from "@elpis/common";

import type { CoreModule } from "../core-module";
import type { CycleDeVie } from "../cycle";
import type { Journal } from "../journal";
import type { Famille } from "../routes";
import {
  activeGenerations,
  CHEMIN_GENERATIONS,
  DELAI_RECHARGEMENT_MS,
  gracefulDrainSeconds,
  knownGenerations,
  planifierRechargement,
} from "./redemarrage";
import type { SourceGenerations } from "./redemarrage";

interface InternalRestartDeps {
  readonly cycle: CycleDeVie;
  readonly journal: Journal;
  readonly generations?: SourceGenerations;
}

export function internalRestartFamily(dep: InternalRestartDeps): Famille {
  const generations = dep.generations ?? activeGenerations;
  return {
    nom: "internal-restart",
    routes: [
      {
        methode: "POST",
        chemin: "/api/admin/internal/restart-self",
        processus: ["main", "admin"],
        acces: "interne",
        traiter: async () => {
          planifierRechargement(dep.cycle, dep.journal, DELAI_RECHARGEMENT_MS, generations);
          let active: number | null = null;
          try {
            active = (await generations()) ?? 0;
          } catch (e) {
            warnThrottled("[admin/restart-self] generations unreadable", e);
          }
          return {
            ok: true,
            scheduled_in_sec: 5,
            pid: process.pid,
            method: "sighup",
            active_generations: active,
            drain_max_s: gracefulDrainSeconds(),
          };
        },
      },
      {
        methode: "GET",
        chemin: CHEMIN_GENERATIONS,
        processus: ["main"],
        acces: "interne",
        traiter: async () => ({ active_generations: await activeGenerations() }),
      },
    ],
  };
}

export const module: CoreModule = {
  name: "internal-restart",
  routes: (ctx) =>
    internalRestartFamily({
      cycle: ctx.cycle,
      journal: ctx.journal.child({ domaine: "admin" }),
      generations: knownGenerations(ctx.events.versMain),
    }),
};
