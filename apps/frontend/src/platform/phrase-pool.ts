// SPDX-License-Identifier: MIT
/** apps/frontend/src/platform/phrase-pool.ts — a pool of catalogue phrases drawn at random, never the same twice in a row; each pool keeps its own memory (waiting lines, empty states, tips…). */
import type { TextKey } from "./i18n";

export interface PhrasePool<K extends TextKey> {
  readonly keys: readonly K[];
  /** The key of the next phrase: any but the one drawn last (a one-phrase pool repeats it). */
  draw(): K;
}

export function createPhrasePool<K extends TextKey>(
  keys: readonly K[],
  random: () => number = Math.random,
): PhrasePool<K> {
  if (!keys.length) throw new Error("phrase pool: no phrase");
  let last = -1;
  return {
    keys,
    draw() {
      const n = keys.length;
      const avoid = last >= 0 && n > 1;
      let i = Math.min(Math.floor(random() * (avoid ? n - 1 : n)), n - 1);
      if (avoid && i >= last) i += 1;
      last = i;
      return keys[i] as K;
    },
  };
}
