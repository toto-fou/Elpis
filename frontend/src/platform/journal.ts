// SPDX-License-Identifier: MIT
/** frontend/src/platform/journal.ts — seul point d'écriture vers la console du navigateur (règle `no-console` ailleurs). */
/* eslint-disable no-console */

const INTERVALLE_LIMITE_MS = 30_000;
const dernieresAlertes = new Map<string, number>();

export const journal = {
  debug: (...args: unknown[]): void => console.debug(...args),
  info: (...args: unknown[]): void => console.info(...args),
  avertir: (...args: unknown[]): void => console.warn(...args),
  /** Warns at most once per `key` every 30 s: for failures inside loops and polling. */
  warnThrottled: (key: string, ...args: unknown[]): void => {
    const maintenant = Date.now();
    const derniere = dernieresAlertes.get(key);
    if (derniere !== undefined && maintenant - derniere < INTERVALLE_LIMITE_MS) return;
    dernieresAlertes.set(key, maintenant);
    console.warn(...args);
  },
  erreur: (...args: unknown[]): void => console.error(...args),
};
