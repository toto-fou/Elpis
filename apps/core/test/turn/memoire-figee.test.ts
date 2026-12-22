// SPDX-License-Identifier: MIT
/** apps/core/test/turn/memoire-figee.test.ts — the memory block stays in the head for the whole conversation; a change is announced once, a compaction refreshes it. */
import { describe, expect, it } from "vitest";

import {
  ANNONCE_MEMOIRE_MAX,
  annonceMemoire,
  empreinteMemoire,
  memoireDuTour,
} from "../../src/turn/memoire-figee";

const TOUR = { round: 0, garder: true, annoncer: true, rank: 1 };
const A = "# Memory (snapshot)\n\n## MEMORY.md\n[ab12] likes tea";
const B = "# Memory (snapshot)\n\n## MEMORY.md\n[ab12] likes tea\n§\n[cd34] works on Elpis";
const figee = (text: string, seen = text, round = 0) => ({ text, round, seen: empreinteMemoire(seen) });

describe("memoireDuTour", () => {
  it("first turn: the memory read now goes in the head and is recorded", () => {
    expect(memoireDuTour(A, null, TOUR)).toEqual({
      bloc: A,
      annonce: null,
      aEnregistrer: { text: A, round: 0, seen: empreinteMemoire(A) },
    });
  });

  it("unchanged memory: the snapshot is replayed and nothing is written", () => {
    expect(memoireDuTour(A, figee(A), TOUR)).toEqual({ bloc: A, annonce: null });
  });

  it("changed memory: the head keeps the snapshot and the change is announced once", () => {
    const r = memoireDuTour(B, figee(A), TOUR);
    expect(r.bloc).toBe(A);
    expect(r.annonce).toBe(annonceMemoire(B));
    expect(r.annonce).toContain("[cd34] works on Elpis");
    expect(r.aEnregistrer).toEqual({ text: A, round: 0, seen: empreinteMemoire(B), rank: 1 });
    expect(memoireDuTour(B, figee(A, B), TOUR)).toEqual({ bloc: A, annonce: null });
  });

  it("the question that carried the change is edited or regenerated: announced again", () => {
    const told = { ...figee(A, B), rank: 1 };
    expect(memoireDuTour(B, told, TOUR).annonce).toBe(annonceMemoire(B));
    expect(memoireDuTour(B, told, { ...TOUR, rank: 2 })).toEqual({ bloc: A, annonce: null });
  });

  it("nothing left after an announced change: the head is emptied and the removal announced", () => {
    const r = memoireDuTour(null, { ...figee(A, B), rank: 1 }, { ...TOUR, rank: 2 });
    expect([r.bloc, r.annonce]).toEqual(["", annonceMemoire("")]);
  });

  it("moved to another project, then a turn with no question: the head is refreshed", () => {
    const moved = { ...TOUR, annoncer: false, project: 2 };
    const r = memoireDuTour(B, { ...figee(A), project: 1 }, moved);
    expect([r.bloc, r.annonce, r.aEnregistrer?.project]).toEqual([B, null, 2]);
    expect(memoireDuTour(B, { ...figee(A), project: 2 }, moved)).toEqual({ bloc: A, annonce: null });
  });

  it("emptied memory: announced as empty", () => {
    const r = memoireDuTour("", figee(A), TOUR);
    expect(r.bloc).toBe(A);
    expect(r.annonce).toContain("now empty");
  });

  it("no user question (resume, job wake): the change waits for the next question", () => {
    expect(memoireDuTour(B, figee(A), { ...TOUR, annoncer: false })).toEqual({ bloc: A, annonce: null });
  });

  it("a compaction since the snapshot refreshes the head", () => {
    expect(memoireDuTour(B, figee(A), { ...TOUR, round: 1 })).toEqual({
      bloc: B,
      annonce: null,
      aEnregistrer: { text: B, round: 1, seen: empreinteMemoire(B) },
    });
  });

  it("an announcement too long for a stored suffix refreshes the head instead", () => {
    const long = `${A}\n§\n[ef56] ${"x".repeat(ANNONCE_MEMOIRE_MAX)}`;
    const r = memoireDuTour(long, figee(A), TOUR);
    expect(r).toEqual({
      bloc: long,
      annonce: null,
      aEnregistrer: { text: long, round: 0, seen: empreinteMemoire(long) },
    });
  });

  it("not kept (unreadable chat): the memory read now, nothing written", () => {
    expect(memoireDuTour(B, figee(A), { ...TOUR, garder: false })).toEqual({ bloc: B, annonce: null });
  });

  it("memory off: no block, the snapshot is removed", () => {
    expect(memoireDuTour(null, figee(A), TOUR)).toEqual({ bloc: "", annonce: null, aEnregistrer: null });
    expect(memoireDuTour(null, null, TOUR)).toEqual({ bloc: "", annonce: null });
    expect(memoireDuTour(null, figee(A), { ...TOUR, garder: false })).toEqual({ bloc: "", annonce: null });
  });
});
