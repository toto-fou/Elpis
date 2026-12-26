// SPDX-License-Identifier: MIT
/** apps/toolhost/src/office/previews/turns.ts — work done one at a time under a name; this host alone makes previews, so nothing is locked on disk. */

const turns = new Map<string, Promise<unknown>>();
export const isHeld = (name: string): boolean => turns.has(name);
/** Something is being done to the preview of this key. */
export const isBusy = (key: string): boolean => [...turns.keys()].some((name) => name.includes(key));

/** Does `work` once what was asked before under this name is over. */
export async function inTurn<T>(name: string, work: () => Promise<T>): Promise<T> {
  const turn = Promise.allSettled([turns.get(name)]).then(work);
  turns.set(name, turn);
  try {
    return await turn;
  } finally {
    if (turns.get(name) === turn) turns.delete(name);
  }
}
