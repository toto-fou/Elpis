// SPDX-License-Identifier: MIT
/** apps/core/src/turn/memoire-figee.ts — memory block frozen in the system head for a whole conversation, later changes announced once after the question. */
import { createHash } from "node:crypto";

import type { MemorySnapshot } from "../chat/rows-schema";

/** Longest announcement: beyond it the head is refreshed instead (a stored question suffix is cut at 8 000 characters). */
export const ANNONCE_MEMOIRE_MAX = 5000;

export interface MemoireDuTour {
  /** Memory block of the system head. */
  readonly bloc: string;
  /** `<memory_update>` joined to the question, `null` when nothing changed. */
  readonly annonce: string | null;
  /** State recorded at the end of the turn: absent kept, `null` removed. */
  readonly aEnregistrer?: MemorySnapshot | null;
}

export function empreinteMemoire(bloc: string): string {
  return createHash("sha1").update(bloc).digest("hex").slice(0, 16);
}

export function annonceMemoire(bloc: string): string {
  return bloc
    ? `<memory_update>\nYour memory changed after the snapshot in the system prompt was taken (by you, in another conversation or by the user). It now reads as follows and replaces that snapshot:\n\n${bloc}\n</memory_update>`
    : "<memory_update>\nYour memory is now empty: disregard the memory snapshot in the system prompt.\n</memory_update>";
}

/** `actuel` is the memory rendered now (`null`: memory off); the snapshot holds until a compaction, a change is announced once on a user question. */
export function memoireDuTour(
  actuel: string | null,
  figee: MemorySnapshot | null,
  o: { readonly round: number; readonly garder: boolean; readonly annoncer: boolean },
): MemoireDuTour {
  if (actuel === null)
    return { bloc: "", annonce: null, ...(figee && o.garder ? { aEnregistrer: null } : {}) };
  if (!o.garder) return { bloc: actuel, annonce: null };
  const seen = empreinteMemoire(actuel);
  const neuve: MemoireDuTour = {
    bloc: actuel,
    annonce: null,
    aEnregistrer: { text: actuel, round: o.round, seen },
  };
  if (figee === null || figee.round !== o.round) return neuve;
  if (figee.seen === seen || !o.annoncer) return { bloc: figee.text, annonce: null };
  const annonce = annonceMemoire(actuel);
  if (annonce.length > ANNONCE_MEMOIRE_MAX) return neuve;
  return { bloc: figee.text, annonce, aEnregistrer: { ...figee, seen } };
}
