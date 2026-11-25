// SPDX-License-Identifier: MIT
/** packages/http/src/cycle.ts — startup and shutdown tasks of a process (core and tool host): order, background tasks, bounded graceful stop. */
import type { Journal } from "./journal";

type Action = () => unknown;

interface Demarrage<M extends string> {
  nom: string;
  executer: Action;
  modes: readonly M[] | undefined;
  arrierePlan: boolean;
}

/** `modes` exists only when the lifecycle is typed with modes, so a mode-less host cannot pass one that is silently ignored. */
type StartOptions<M extends string> = { arrierePlan?: boolean } & ([M] extends [never]
  ? object
  : { modes?: readonly M[] });

export class CycleDeVie<M extends string = never> {
  private readonly demarrages: Demarrage<M>[] = [];
  private readonly arrets: { nom: string; executer: Action }[] = [];
  protected readonly enCours = new Set<Promise<unknown>>();
  private readonly controleurArret = new AbortController();
  private readonly journal: Journal;
  private readonly defaultActionTimeoutMs: number;

  constructor(journal: Journal, defaultActionTimeoutMs = 5_000) {
    this.journal = journal;
    this.defaultActionTimeoutMs = defaultActionTimeoutMs;
  }

  /** Aborted when the stop begins: long streams (SSE) and background loops end. */
  get signalArret(): AbortSignal {
    return this.controleurArret.signal;
  }

  get arretEnCours(): boolean {
    return this.controleurArret.signal.aborted;
  }

  auDemarrage(nom: string, executer: Action, options: StartOptions<M> = {}): void {
    this.demarrages.push({
      nom,
      executer,
      modes: (options as { modes?: readonly M[] }).modes,
      arrierePlan: options.arrierePlan ?? false,
    });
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

  /** A failure is logged without blocking startup; a background task does not delay listening. */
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

  /** Background tasks first (they see `signalArret`), then the stop actions, each bounded. */
  async executerArrets(
    delaiTachesFondMs = 5_000,
    delaiActionMs = this.defaultActionTimeoutMs,
  ): Promise<void> {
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

/** True if the promise settles before the delay; its errors propagate. */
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
