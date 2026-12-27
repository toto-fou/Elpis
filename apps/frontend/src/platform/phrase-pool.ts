// SPDX-License-Identifier: MIT
/** apps/frontend/src/platform/phrase-pool.ts — a pool of catalogue phrases drawn at random, never the same twice in a row; each pool keeps its own memory (waiting lines, empty states, tips…). */
import type { TextKey } from "./i18n";

export interface PhrasePool<K extends TextKey> {
  readonly keys: readonly K[];
  /** The key of the next phrase among those `fits` keeps (all by default): any but the one drawn last, repeated only when it is the sole choice. */
  draw(fits?: (key: K) => boolean): K;
}

export function createPhrasePool<K extends TextKey>(
  keys: readonly K[],
  random: () => number = Math.random,
): PhrasePool<K> {
  if (!keys.length) throw new Error("phrase pool: no phrase");
  let last: K | undefined;
  return {
    keys,
    draw(fits = () => true) {
      const fitting = keys.filter(fits);
      const others = fitting.filter((key) => key !== last);
      const choice = others.length ? others : fitting.length ? fitting : keys;
      last = choice[Math.min(Math.floor(random() * choice.length), choice.length - 1)] as K;
      return last;
    },
  };
}
