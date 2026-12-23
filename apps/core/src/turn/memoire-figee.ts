// SPDX-License-Identifier: MIT
/** apps/core/src/turn/memoire-figee.ts — project and memory block frozen in the system head for a whole conversation, later changes announced once after the question. */
import { createHash } from "node:crypto";

import type { MemorySnapshot } from "../chat/rows-schema";
import { neutraliserBalisesHarnais } from "../context/elagage";
import { PROJECT_NOTES_GUIDE } from "../memory/notes-guide";

/** Longest announcement: beyond it the head is refreshed instead (room for the longest instructions, the profile and the notes shown; `SUFFIXE_LLM_MAX` keeps some for the recall). */
export const ANNONCE_MEMOIRE_MAX = 12_500;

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
    ? `<memory_update>\nYour memory or the project of this conversation changed after the snapshot in the system prompt was taken (by you, in another conversation or by the user). They now read as follows and replace that snapshot:\n\n${neutraliserBalisesHarnais(bloc)}\n</memory_update>`
    : "<memory_update>\nYour memory is now empty and this conversation has no project: disregard their snapshot in the system prompt.\n</memory_update>";
}

/** `actuel` is the project and memory rendered now (`null`: no project and memory off); the snapshot holds until a compaction, a change is announced once on a user question. */
export function memoireDuTour(
  actuel: string | null,
  stored: MemorySnapshot | null,
  o: {
    readonly round: number;
    readonly garder: boolean;
    readonly annoncer: boolean;
    /** Rank of the current question: edited or regenerated, it loses the announcement it carried. */
    readonly rank: number;
    /** Project of the chat: the memory tool writes in its store. */
    readonly project?: number | undefined;
  },
): MemoireDuTour {
  // Nothing left: the head is emptied, and past announcements still in the history are answered by a last one.
  if (actuel === null && (stored?.rank === undefined || !o.garder))
    return { bloc: "", annonce: null, ...(stored && o.garder ? { aEnregistrer: null } : {}) };
  const figee = actuel === null && stored ? { ...stored, text: "" } : stored;
  const now = actuel ?? "";
  if (!o.garder) return { bloc: now, annonce: null };
  const seen = empreinteMemoire(now);
  const filed = o.project === undefined ? {} : { project: o.project };
  const neuve: MemoireDuTour = {
    bloc: now,
    annonce: null,
    aEnregistrer: { text: now, round: o.round, seen, ...filed },
  };
  if (figee === null || figee.round !== o.round) return neuve;
  // Moved to another project and no question to say so: the head must not show a store the tool no longer writes in.
  if (!o.annoncer && figee.project !== o.project) return neuve;
  const told = figee.rank === undefined || o.rank > figee.rank;
  if ((told && figee.seen === seen) || !o.annoncer) return { bloc: figee.text, annonce: null };
  // The guide never changes: when the head holds it, the announcement does not repeat it.
  const annonce = annonceMemoire(
    figee.text.includes(PROJECT_NOTES_GUIDE)
      ? now.replace(PROJECT_NOTES_GUIDE, () => "Memory: same rules for the notes as in the snapshot.")
      : now,
  );
  if (annonce.length > ANNONCE_MEMOIRE_MAX) return neuve;
  const { project: _shown, ...kept } = figee;
  return { bloc: figee.text, annonce, aEnregistrer: { ...kept, seen, rank: o.rank, ...filed } };
}
