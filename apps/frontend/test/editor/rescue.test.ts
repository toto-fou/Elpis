// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/rescue.test.ts — fin de session avec des tampons modifiés : copiés sous la clé du compte avec leur base disque, proposés au même compte seulement, restaurés par édition minimale sur la base d'origine (précondition d'enregistrement intacte). */
import { ref } from "vue";
import { beforeEach, describe, expect, it } from "vitest";

import { minimalEdit } from "../../src/features/editor/model-writing";
import { setupEditorRescue } from "../../src/features/editor/rescue";
import { FakeModel } from "./fake-model";

function world(account: string) {
  const table: Record<string, FakeModel> = {};
  const original: Record<string, string> = {};
  const bases: Array<[string, number | null, string | null]> = [];
  const questions: string[] = [];
  let response = true;
  const refs = {
    user: ref<{ username?: string } | null>({ username: account }),
    openTabs: ref([{ path: "a.py" }, { path: "b.py" }, { path: "ro.docx" }]),
    activeTabPath: ref<string | null>("a.py"),
    isEditorDirty: ref(false),
    models: { ok: (p: string) => !!table[p] && !table[p].released, table },
    fileShas: { "a.py": "sha-a" } as Record<string, string>,
    fileMtimes: ref<Record<string, number>>({ "a.py": 100 }),
    fileFormats: { "a.py": { bom: true } } as Record<string, { bom: boolean }>,
  };
  const open = (p: string, t: string): FakeModel => {
    const m = new FakeModel(t);
    table[p] = m;
    original[p] = t;
    return m;
  };
  const s = setupEditorRescue(refs, {
    isDirty: (p) => !!table[p] && table[p].getValue() !== original[p],
    readOnly: (p) => p.endsWith(".docx"),
    openFile: (p) => {
      if (!table[p]) open(p, "disque " + p);
      return Promise.resolve();
    },
    minimalEdit: (m, a, b) => minimalEdit(m as FakeModel, a, b),
    setBase: (p, mt, sha) => bases.push([p, mt, sha]),
    confirm: (title) => {
      questions.push(title);
      return Promise.resolve(response);
    },
    refreshDirty: () => undefined,
    toast: () => undefined,
  });
  return {
    refs,
    s,
    table,
    bases,
    questions,
    open,
    refuse: () => {
      response = false;
    },
  };
}

beforeEach(() => localStorage.clear());

describe("fin de session avec des tampons modifiés", () => {
  it("seuls les onglets modifiés et modifiables sont mis de côté, avec leur base disque", () => {
    const w = world("alice");
    w.open("a.py", "v1").text = "v1 modifié";
    w.open("b.py", "propre");
    w.open("ro.docx", "x").text = "y";
    expect(w.s.rescueDirtyBuffers().saved).toBe(1);
    const guard = JSON.parse(localStorage.getItem("elpis.editor.rescue.alice") ?? "[]") as unknown[];
    expect(guard).toMatchObject([
      { path: "a.py", content: "v1 modifié", sha: "sha-a", mtime: 100, bom: true },
    ]);
  });

  it("restauration au même compte : modèles rouverts puis réécrits par opérations, base d'origine reposée, clé vidée", async () => {
    const before = world("alice");
    before.open("a.py", "v1").text = "v1 modifié";
    before.s.rescueDirtyBuffers();
    const after = world("alice");
    await after.s._maybeRestoreRescued();
    const m = after.table["a.py"] as FakeModel;
    expect(m.getValue()).toBe("v1 modifié");
    expect(m.setValues).toBe(0);
    expect(after.bases).toEqual([["a.py", 100, "sha-a"]]);
    expect(after.refs.isEditorDirty.value).toBe(true);
    expect(localStorage.getItem("elpis.editor.rescue.alice")).toBeNull();
    await after.s._maybeRestoreRescued();
    expect(after.questions).toHaveLength(1);
  });

  it("un autre compte ne voit jamais les tampons du précédent ; un refus les oublie", async () => {
    const alice = world("alice");
    alice.open("a.py", "v1").text = "secret";
    alice.s.rescueDirtyBuffers();
    const bob = world("bob");
    await bob.s._maybeRestoreRescued();
    expect(bob.questions).toEqual([]);
    expect(bob.table["a.py"]).toBeUndefined();
    const alice2 = world("alice");
    alice2.refuse();
    await alice2.s._maybeRestoreRescued();
    expect(alice2.questions).toHaveLength(1);
    expect(alice2.table["a.py"]).toBeUndefined();
    expect(localStorage.getItem("elpis.editor.rescue.alice")).toBeNull();
  });
});
