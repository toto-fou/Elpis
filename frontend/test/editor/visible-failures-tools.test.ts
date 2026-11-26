// SPDX-License-Identifier: MIT
/** frontend/test/editor/visible-failures-tools.test.ts — Git repositories list, commit diff and code copy: a failed request or write is shown to the user. */
import { ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { creerEtatEditeur } from "../../src/features/editor/etat";
import type { Onglet } from "../../src/features/editor/fichiers";
import { setupEditorGit } from "../../src/features/editor/git";
import { setupEditorTools } from "../../src/features/editor/outils-editeur";

const SUITE = "Réessayez, ou demandez à votre administrateur si le problème persiste.";

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function json(corps: unknown, status = 200): Response {
  return new Response(JSON.stringify(corps), { status, headers: { "Content-Type": "application/json" } });
}

function monterGit(reponse: { current: () => Response | null }) {
  const toasts: Array<[string, string | undefined]> = [];
  const api = setupEditorGit(
    {
      openTabs: ref<Onglet[]>([]),
      models: {},
      originalFileContent: {},
      readOnlyTabs: ref(new Set<string>()),
    },
    {
      showToast: (m, t) => toasts.push([m, t]),
      fetchAuth: () => Promise.resolve(reponse.current()),
      openPrompt: () => Promise.resolve(""),
      openConfirm: () => Promise.resolve(true),
    },
    {},
  );
  return { api, toasts };
}

describe("git repositories list", () => {
  it("a 500 is shown once per streak, a null response too after recovery, a 404 is only logged", async () => {
    const rep = { current: (): Response | null => json({}, 500) };
    const v = monterGit(rep);
    await v.api.gitLoadRepos();
    await v.api.gitLoadRepos();
    expect(v.toasts).toEqual([["Dépôts Git non actualisés. " + SUITE, "error"]]);
    rep.current = () => json({ repos: [{ path: "a", name: "a", branch: "main" }] });
    await v.api.gitLoadRepos();
    expect(v.api.gitRepos.value).toHaveLength(1);
    rep.current = () => null;
    await v.api.gitLoadRepos();
    expect(v.toasts).toHaveLength(2);
  });

  it("a 404 is only logged", async () => {
    const v = monterGit({ current: () => json({}, 404) });
    await v.api.gitLoadRepos();
    expect(v.toasts).toEqual([]);
  });
});

describe("commit diff", () => {
  it("a 500 shows a toast and releases the loading flag", async () => {
    const v = monterGit({ current: () => json({}, 500) });
    await v.api.gitViewCommitDiff("abc");
    expect(v.toasts).toEqual([["Diff du commit indisponible. " + SUITE, "error"]]);
    expect(v.api.gitLoading.value).toBe(false);
    expect(v.api.gitDiffData.value).toBeNull();
  });
});

describe("code copy", () => {
  it("a refused clipboard write shows an error toast", async () => {
    const e = creerEtatEditeur();
    e.editorCtxMenu.value = { ...e.editorCtxMenu.value, selectionText: "x = 1" };
    vi.stubGlobal("navigator", { clipboard: { writeText: () => Promise.reject(new Error("denied")) } });
    const toasts: Array<[string, string | undefined]> = [];
    const outils = setupEditorTools(
      e,
      {} as never,
      {} as never,
      { showToast: (m: string, t?: string) => toasts.push([m, t]) } as never,
      ref({}) as never,
      ref(null),
    );
    outils.editorCtxCopy();
    await vi.waitFor(() => expect(toasts).toHaveLength(1));
    expect(toasts[0]).toEqual(["Copie impossible. " + SUITE, "error"]);
  });
});
