// SPDX-License-Identifier: MIT
/** apps/core/src/cycle.ts — tâches de démarrage et d'arrêt du process, dans l'ordre du `lifespan` Python. */
import { CycleDeVie as CycleDeVieBase } from "@elpis/http";

import type { Journal } from "./journal";
import type { ModeApp } from "./mode";

/** Arrêt gracieux de main.ts : les générations en cours ont jusqu'à 300 s (`drain_max_s` des routes de redémarrage). */
export const DELAI_ARRET_MS = 300_000;

/** Code de sortie d'un process qui s'arrête pour être relancé (EX_TEMPFAIL) : `deploy/node/relance.sh` le relance, tout autre code l'arrête. */
export const CODE_SORTIE_REDEMARRAGE = 75;

/** Code de sortie après un arrêt gracieux : le code de redémarrage si le process a été arrêté pour redémarrer, sinon 0 (réussi) ou 1. */
export function codeDeSortie(redemarrage: boolean, reussi: boolean): number {
  if (redemarrage) return CODE_SORTIE_REDEMARRAGE;
  return reussi ? 0 : 1;
}

export class CycleDeVie extends CycleDeVieBase<ModeApp> {
  private redemarreur: (() => void) | undefined;
  private redemarrageDemande = false;

  constructor(journal: Journal) {
    super(journal, 10_000);
  }

  /** Tâches de fond suivies et pas encore terminées (`_bg_tasks`). */
  get nombreTachesFond(): number {
    return this.enCours.size;
  }

  override demarrer(mode: ModeApp): Promise<void> {
    return super.demarrer(mode);
  }

  /** Posé par main.ts : un redémarrage demandé passe par l'arrêt gracieux (SIGHUP, sortie 75), que systemd ou relance.sh relance. */
  brancherRedemarrage(executer: () => void): void {
    this.redemarreur = executer;
  }

  /** Un seul par process ; faux si rien n'est branché (tests) ou si l'arrêt a déjà commencé. */
  demanderRedemarrage(): boolean {
    if (this.redemarrageDemande || this.arretEnCours || !this.redemarreur) return false;
    this.redemarrageDemande = true;
    this.redemarreur();
    return true;
  }
}
