// SPDX-License-Identifier: MIT
/** frontend/src/platform/journal.ts — seul point d'écriture vers la console du navigateur (règle `no-console` ailleurs). */
/* eslint-disable no-console */

const THROTTLE_MS = 60_000;
const lastWarnAt = new Map<string, number>();

export const journal = {
  debug: (...args: unknown[]): void => console.debug(...args),
  info: (...args: unknown[]): void => console.info(...args),
  avertir: (...args: unknown[]): void => console.warn(...args),
  /** Warn at most once per `cause` per minute (hot paths such as rendering). */
  avertirLimite: (cause: string, ...args: unknown[]): void => {
    const now = Date.now();
    const last = lastWarnAt.get(cause);
    if (last !== undefined && now - last < THROTTLE_MS) return;
    lastWarnAt.set(cause, now);
    console.warn(...args);
  },
  erreur: (...args: unknown[]): void => console.error(...args),
};
