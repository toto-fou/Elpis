// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/studio/editor/history.ts — undo and redo over a list of applied steps, as immutable values. */

interface History<T> {
  readonly done: readonly T[];
  readonly undone: readonly T[];
}

export function emptyHistory<T>(): History<T> {
  return { done: [], undone: [] };
}

/** A new step forgets what was undone. */
export function record<T>(h: History<T>, step: T): History<T> {
  return { done: [...h.done, step], undone: [] };
}

export function undo<T>(h: History<T>): History<T> {
  const last = h.done[h.done.length - 1];
  if (last === undefined) return h;
  return { done: h.done.slice(0, -1), undone: [last, ...h.undone] };
}

export function redo<T>(h: History<T>): History<T> {
  const [next, ...rest] = h.undone;
  if (next === undefined) return h;
  return { done: [...h.done, next], undone: rest };
}
