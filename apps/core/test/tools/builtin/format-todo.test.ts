// SPDX-License-Identifier: MIT
/** apps/core/test/tools/builtin/format-todo.test.ts — forme canonique de la liste de tâches : listes Python rejouées. */
import "../../moteur-environnement";

import { describe, expect, it } from "vitest";

import { counts, currentTask, renderChecklist } from "../../../src/tools/builtin/format-todo";
import { lireVecteurs } from "../../vecteurs-moteur";

const V = lireVecteurs<{
  cas: { todos: unknown[] | null; checklist: string; comptes: unknown; en_cours: string | null }[];
}>("outils-format-todo");

/** A value Python's `str(v or "")` turned into text: a number other than 0, `true`, or a non-empty list or object. */
const truthyNonText = (v: unknown): boolean =>
  v !== null &&
  v !== undefined &&
  typeof v !== "string" &&
  v !== false &&
  v !== 0 &&
  !(Array.isArray(v) && v.length === 0) &&
  !(typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 0);

/** A list holding an item whose content or status only Python's `str` read as text (stored items are read as text). */
const textByPython = (todos: unknown[] | null): boolean =>
  (todos ?? []).some(
    (it: unknown) =>
      typeof it === "object" &&
      it !== null &&
      ["content", "status"].some((k) => truthyNonText(Object.getOwnPropertyDescriptor(it, k)?.value)),
  );

describe("forme canonique des tâches", () => {
  it("liste, comptes et tâche en cours identiques au Python", () => {
    // Changed (F3.3): a content or status that is not text reads as empty (pending); cases holding one may differ, and only those do.
    let changed = 0;
    for (const c of V.cas) {
      const now = [renderChecklist(c.todos), counts(c.todos), currentTask(c.todos)];
      if (textByPython(c.todos)) {
        if (JSON.stringify(now) !== JSON.stringify([c.checklist, c.comptes, c.en_cours])) changed += 1;
        continue;
      }
      expect(renderChecklist(c.todos)).toBe(c.checklist);
      expect(counts(c.todos)).toEqual(c.comptes);
      expect(currentTask(c.todos)).toBe(c.en_cours);
    }
    expect(changed).toBe(175);
  });
});
