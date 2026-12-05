// SPDX-License-Identifier: MIT
/** apps/core/test/tools/builtin/format-todo.test.ts — forme canonique de la liste de tâches : listes enregistrées et leur rendu. */
import "../../moteur-environnement";

import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { counts, currentTask, renderChecklist } from "../../../src/tools/builtin/format-todo";

const V = JSON.parse(
  readFileSync(new URL("../../vecteurs/outils-format-todo.json", import.meta.url), "utf-8"),
) as {
  cas: { todos: unknown[] | null; checklist: string; counts: unknown; current: string | null }[];
};

describe("forme canonique des tâches", () => {
  it("liste, comptes et tâche en cours des listes enregistrées", () => {
    expect(V.cas.length).toBeGreaterThan(100);
    for (const c of V.cas) {
      expect(renderChecklist(c.todos)).toBe(c.checklist);
      expect(counts(c.todos)).toEqual(c.counts);
      expect(currentTask(c.todos)).toBe(c.current);
    }
  });
});
