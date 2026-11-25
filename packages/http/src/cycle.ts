// SPDX-License-Identifier: MIT
/** packages/http/src/cycle.ts — tâches de démarrage et d'arrêt d'un process (core et hôte d'outils) : ordre, arrière-plan, arrêt gracieux borné. */
import type { Journal } from "./journal";

type Action = () => unknown;

interface Demarrage<M extends string> {
  nom: string;
  executer: Action;
  modes: readonly M[] | undefined;
  arrierePlan: boolean;
}

export class CycleDeVie<M extends string = never> {
  private readonly demarrages: Demarrage<M>[] = [];
  private readonly arrets: { nom: string; executer: Action }[] = [];
  protected readonly enCours = new Set<Promise<unknown>>();
  private readonly controleurArret = new AbortController();
  private readonly journal: Journal;
  private readonly delaiActionDefautMs: number;

  constructor(journal: Journal, delaiActionDefautMs = 5_000) {
    this.journal = journal;
    this.delaiActionDefautMs = delaiActionDefautMs;
  }

  /** Levé au début de l'arrêt : les flux longs (SSE) et les boucles de fond s'arrêtent. */
  get signalArret(): AbortSignal {
    return this.controleurArret.signal;
  }

  get arretEnCours(): boolean {
    return this.controleurArret.signal.aborted;
  }

  auDemarrage(
    nom: string,
    executer: Action,
    options: { modes?: readonly M[]; arrierePlan?: boolean } = {},
  ): void {
    this.demarrages.push({ nom, executer, modes: options.modes, arrierePlan: options.arrierePlan ?? false });
  }

  alArret(nom: string, executer: Action): void {
    this.arrets.push({ nom, executer });
  }

  suivre(nom: string, tache: Promise<unknown>): void {
    const suivie = tache.catch((e: unknown) => {
      this.journal.warn({ err: e }, `tâche de fond ${nom} en échec`);
    });
    this.enCours.add(suivie);
    void suivie.finally(() => this.enCours.delete(suivie));
  }

  /** Un échec est journalisé sans empêcher le démarrage ; une tâche d'arrière-plan ne retarde pas l'écoute. */
  async demarrer(mode?: M): Promise<void> {
    for (const d of this.demarrages) {
      if (d.modes && (mode === undefined || !d.modes.includes(mode))) continue;
      if (d.arrierePlan) {
        this.suivre(d.nom, Promise.resolve().then(d.executer));
        continue;
      }
      try {
        await d.executer();
      } catch (e) {
        this.journal.warn({ err: e }, `démarrage : ${d.nom} en échec`);
      }
    }
  }

  annoncerArret(): void {
    if (!this.controleurArret.signal.aborted) this.controleurArret.abort(new Error("arrêt du process"));
  }

  /** Tâches de fond d'abord (elles voient `signalArret`), puis les actions d'arrêt, chacune bornée. */
  async executerArrets(delaiTachesFondMs = 5_000, delaiActionMs = this.delaiActionDefautMs): Promise<void> {
    this.annoncerArret();
    if (this.enCours.size > 0) await borner(Promise.allSettled([...this.enCours]), delaiTachesFondMs);
    for (const a of this.arrets) {
      try {
        const fini = await borner(Promise.resolve().then(a.executer), delaiActionMs);
        if (!fini) this.journal.warn(`arrêt : ${a.nom} dépasse ${delaiActionMs / 1000} s, abandonné`);
      } catch (e) {
        this.journal.warn({ err: e }, `arrêt : ${a.nom} en échec`);
      }
    }
  }
}

/** Vrai si la promesse se règle avant le délai ; ses erreurs remontent. */
async function borner(promesse: Promise<unknown>, delaiMs: number): Promise<boolean> {
  let minuterie: NodeJS.Timeout | undefined;
  const delai = new Promise<false>((fin) => {
    minuterie = setTimeout(() => fin(false), delaiMs);
  });
  try {
    return await Promise.race([promesse.then(() => true as const), delai]);
  } finally {
    clearTimeout(minuterie);
  }
}
