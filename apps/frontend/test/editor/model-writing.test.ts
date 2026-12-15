// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/model-writing.test.ts — écritures programmatiques : édition minimale par opérations (jamais `setValue`), plage rendue, filet de remplacement complet. */
import { describe, expect, it } from "vitest";

import { minimalEdit, replaceContent } from "../../src/features/editor/model-writing";
import { FakeModel } from "./fake-model";

describe("écritures programmatiques", () => {
  it("édition minimale : une opération sur les lignes changées, plage rendue, aucun setValue", () => {
    const m = new FakeModel("a\nb\nc\nd");
    expect(minimalEdit(m, m.getValue(), "a\nB\nC\nd")).toMatchObject({ startLine: 2, endLine: 3 });
    expect(m.getValue()).toBe("a\nB\nC\nd");
    expect(m.operations).toBe(1);
    expect(m.setValues).toBe(0);
    expect(minimalEdit(m, m.getValue(), m.getValue())).toBeNull();
  });

  it("base fausse fournie par l'appelant : le filet remplace tout le contenu, toujours par opérations", () => {
    const m = new FakeModel("réel");
    expect(minimalEdit(m, "supposé", "voulu")).not.toBeNull();
    expect(m.getValue()).toBe("voulu");
    expect(m.setValues).toBe(0);
    expect(replaceContent(m, "voulu")).toBe(true);
  });
});
