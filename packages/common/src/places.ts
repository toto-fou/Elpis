// SPDX-License-Identifier: MIT
/** packages/common/src/places.ts — places held at the same time, given in order of arrival: their number can change, each wait can be bounded and canceled. */
import { DelaiDepasse, delaiMinuterie, raisonAnnulation } from "./annulation";

interface WaitOptions {
  signal?: AbortSignal | undefined;
  /** Longest wait; none when absent or null. */
  ms?: number | null | undefined;
  /** Served after every other request that waits. */
  low?: boolean | undefined;
}

export class Places {
  private held = 0;
  private readonly waiting: (() => void)[] = [];
  private readonly waitingLow: (() => void)[] = [];
  private size: number;

  constructor(size = 1) {
    this.size = size;
  }

  get inUse(): number {
    return this.held;
  }

  get waited(): number {
    return this.waiting.length + this.waitingLow.length;
  }

  /** Nothing held, nobody waiting. */
  get idle(): boolean {
    return this.held === 0 && this.waited === 0;
  }

  /** Applied at once: a raised number serves those waiting, a lowered one lets the held places end. */
  resize(size: number): void {
    this.size = size;
    this.serve();
  }

  private serve(): void {
    while (this.held < this.size && this.waited > 0) {
      this.held++;
      (this.waiting.shift() ?? this.waitingLow.shift())?.();
    }
  }

  /** A place, as the function that gives it back (once); the wait ends with the reason of `signal`, or `DelaiDepasse` after `ms`. */
  async take({ signal, ms, low }: WaitOptions = {}): Promise<() => void> {
    if (signal?.aborted) throw raisonAnnulation(signal);
    if (this.held < this.size) this.held++;
    else
      await new Promise<void>((resolve, reject) => {
        const queue = low ? this.waitingLow : this.waiting;
        const settle = (end: () => void): void => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", onAbort);
          end();
        };
        const served = (): void => settle(resolve);
        const leave = (reason: unknown): void => {
          queue.splice(queue.indexOf(served), 1);
          settle(() => reject(reason));
        };
        const onAbort = (): void => leave(raisonAnnulation(signal as AbortSignal));
        const limit = delaiMinuterie(ms);
        const timer = limit === null ? undefined : setTimeout(() => leave(new DelaiDepasse()), limit);
        signal?.addEventListener("abort", onAbort, { once: true });
        queue.push(served);
      });
    let given = false;
    return () => {
      if (given) return;
      given = true;
      this.held--;
      this.serve();
    };
  }

  /** Does `work` in a place. */
  async run<T>(work: () => T | Promise<T>, options?: WaitOptions): Promise<T> {
    const leave = await this.take(options);
    try {
      return await work();
    } finally {
      leave();
    }
  }
}

/** Does `work` once what was asked before under this key is over; a key nobody uses any more is forgotten. */
export async function inTurn<K, T>(
  turns: Map<K, Places>,
  key: K,
  work: () => Promise<T>,
  options?: WaitOptions,
): Promise<T> {
  const places = turns.get(key) ?? new Places();
  turns.set(key, places);
  try {
    return await places.run(work, options);
  } finally {
    if (places.idle && turns.get(key) === places) turns.delete(key);
  }
}
