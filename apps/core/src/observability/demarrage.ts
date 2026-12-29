// SPDX-License-Identifier: MIT
/** apps/core/src/observability/demarrage.ts — metrics engine in the lifecycle of the process: process sampler, background monitor of the console, application counters. */
import type { Base } from "@elpis/db";

import { memoKey } from "../core-module";
import type { CoreModule } from "../core-module";
import type { CycleDeVie } from "../cycle";
import type { Evenements } from "../events";
import type { Journal } from "../journal";
import type { ModeApp } from "../mode";
import { processScheduler } from "../routines/ports";
import { nombreTachesChat } from "../turn/etat";
import { Echantillonneur, installerCompteurProcessus } from "./echantillonneur";
import type { ContexteMetriques } from "./providers/base";
import { MoniteurFond } from "./moniteur";
import { contexteMetriques } from "./registre";

export interface MoteurMetriques {
  readonly moniteur: MoniteurFond | null;
  readonly echantillonneur: Echantillonneur;
  readonly contexte: ContexteMetriques;
}

/** Branche le moteur sur le cycle : minuteries démarrées au démarrage, arrêtées dès l'annonce de l'arrêt (aucune ne retient le process). */
export function brancherMoteurMetriques(o: {
  mode: ModeApp;
  base: Base;
  cycle: CycleDeVie;
  evenements: Evenements;
  journal: Journal;
}): MoteurMetriques {
  const { cycle, evenements } = o;
  installerCompteurProcessus("clientsSse", () => evenements.systemEvents.nombreClients);
  installerCompteurProcessus("tachesFond", () => cycle.nombreTachesFond);
  installerCompteurProcessus("tachesChat", nombreTachesChat);
  installerCompteurProcessus("terminaux", () => 0);
  installerCompteurProcessus("routines", () => processScheduler()?.activeRunCount() ?? 0);
  installerCompteurProcessus("planificateurVivant", () => processScheduler()?.schedulerAlive() ?? false);
  const moniteur = o.mode === "admin" ? new MoniteurFond({ journal: o.journal }) : null;
  const echantillonneur = new Echantillonneur(o.base, undefined, (tache) =>
    cycle.suivre("process sample", tache),
  );
  const arreter = (): void => {
    moniteur?.arreter();
    echantillonneur.arreter();
  };
  if (moniteur !== null)
    cycle.auDemarrage("system monitor", () => {
      if (!cycle.arretEnCours) moniteur.demarrer();
    });
  cycle.auDemarrage("process sampler", () => {
    if (!cycle.arretEnCours) echantillonneur.demarrer();
  });
  cycle.signalArret.addEventListener("abort", arreter, { once: true });
  cycle.alArret("metrics engine", arreter);
  return { moniteur, echantillonneur, contexte: contexteMetriques(o.base, moniteur) };
}

/** The metrics engine of the process, read by the metrics page of the console. */
export const METRICS_ENGINE = memoKey<MoteurMetriques>("metrics-engine");

export const module: CoreModule = {
  name: "metrics-engine",
  wire: {
    bus: (ctx) =>
      ctx.provide(
        METRICS_ENGINE,
        brancherMoteurMetriques({
          mode: ctx.mode,
          base: ctx.base,
          cycle: ctx.cycle,
          evenements: ctx.events,
          journal: ctx.journal.child({ domaine: "metrics" }),
        }),
      ),
  },
};
