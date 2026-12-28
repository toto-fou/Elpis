// SPDX-License-Identifier: MIT
/** apps/core/test/scheduler/aides.ts — horloge logique : rejoue l'ordonnanceur sans attente réelle. */
import { LLMQueue } from "../../src/llm/scheduler/file";

type Evenement = { t: number; seq: number; rappel: () => void };

/** Laisse s'exécuter toutes les promesses déjà réveillées. */
export const vider = (): Promise<void> => new Promise((fin) => setImmediate(fin));

export class HorlogeLogique {
  t = 0;
  private seq = 0;
  private readonly evenements: Evenement[] = [];

  planifier(delaiS: number, rappel: () => void): void {
    this.evenements.push({ t: this.t + Math.max(0, delaiS), seq: (this.seq += 1), rappel });
  }

  attendre(delaiS: number): Promise<void> {
    return new Promise((fin) => this.planifier(delaiS, fin));
  }

  /** Comme la boucle asyncio : les rappels d'un même instant d'abord, puis ce qu'ils ont réveillé. */
  async avancer(): Promise<void> {
    await vider();
    while (this.evenements.length > 0) {
      this.t = Math.min(...this.evenements.map((e) => e.t));
      for (const e of this.evenements.filter((x) => x.t === this.t).sort((a, b) => a.seq - b.seq)) {
        this.evenements.splice(this.evenements.indexOf(e), 1);
        e.rappel();
      }
      await vider();
    }
  }
}

/** Suit une promesse sans l'attendre : `etat` passe à `tenue` ou `rejetee`. */
export function suivre<T>(p: Promise<T>): {
  etat: "attente" | "tenue" | "rejetee";
  valeur?: T;
  erreur?: unknown;
} {
  const suivi: { etat: "attente" | "tenue" | "rejetee"; valeur?: T; erreur?: unknown } = { etat: "attente" };
  p.then(
    (valeur) => Object.assign(suivi, { etat: "tenue", valeur }),
    (erreur: unknown) => Object.assign(suivi, { etat: "rejetee", erreur }),
  );
  return suivi;
}

/** Test queue: its servers with their slots (one unless given), and a logical clock for what holds them. */
export function fileDeTest(slots: Record<string, number> = {}): { h: HorlogeLogique; q: LLMQueue } {
  const q = new LLMQueue();
  for (const [server, n] of Object.entries(slots)) q.setCapacity(server, n);
  return { h: new HorlogeLogique(), q };
}
