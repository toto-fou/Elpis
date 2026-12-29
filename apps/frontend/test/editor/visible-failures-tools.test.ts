// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/visible-failures-tools.test.ts — Git repositories list, commit diff and code copy: a failed request or write is shown to the user. */
import { ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setupEditorPreview } from "../../src/features/editor/preview";
import { setupEditorSave } from "../../src/features/editor/saving";
import { createEditorState } from "../../src/features/editor/state";
import type { Tab } from "../../src/features/editor/files";
import { setupEditorGit } from "../../src/features/editor/git";
import { setupEditorTools } from "../../src/features/editor/editor-tools";
import { clientSurFetch, sessionDeTest } from "../aides";

const SUITE = "Réessayez, ou demandez à votre administrateur si le problème persiste.";

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function mountGit(response: { current: () => Response | null }) {
  const toasts: Array<[string, string | undefined]> = [];
  const api = setupEditorGit(
    {
      openTabs: ref<Tab[]>([]),
      models: {},
      originalFileContent: {},
      readOnlyTabs: ref(new Set<string>()),
    },
    {
      showToast: (m, t) => toasts.push([m, t]),
      http: clientSurFetch(() => response.current()),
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
    const v = mountGit(rep);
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
    const v = mountGit({ current: () => json({}, 404) });
    await v.api.gitLoadRepos();
    expect(v.toasts).toEqual([]);
  });
});

describe("commit diff", () => {
  it("a 500 shows a toast and releases the loading flag", async () => {
    const v = mountGit({ current: () => json({}, 500) });
    await v.api.gitViewCommitDiff({ hash: "abc", short: "abc", author: "x", message: "m" });
    expect(v.toasts).toEqual([["Diff du commit indisponible. " + SUITE, "error"]]);
    expect(v.api.gitLoading.value).toBe(false);
    expect(v.api.gitDiffData.value).toBeNull();
  });
});

describe("code copy", () => {
  it("a refused clipboard write shows an error toast", async () => {
    const e = createEditorState();
    e.editorCtxMenu.value = { ...e.editorCtxMenu.value, selectionText: "x = 1" };
    vi.stubGlobal("navigator", { clipboard: { writeText: () => Promise.reject(new Error("denied")) } });
    const toasts: Array<[string, string | undefined]> = [];
    const tools = setupEditorTools(
      e,
      {} as never,
      {} as never,
      { showToast: (m: string, t?: string) => toasts.push([m, t]) } as never,
      ref({}) as never,
      ref(null),
    );
    tools.editorCtxCopy();
    await vi.waitFor(() => expect(toasts).toHaveLength(1));
    expect(toasts[0]).toEqual(["Copie impossible. " + SUITE, "error"]);
  });
});

describe("path opened from the chat", () => {
  const file = (path: string) => ({ name: path, path, type: "file" }) as never;

  it("a file written since the list was read opens; one that is not there is said so", async () => {
    const e = createEditorState();
    e.sandboxFiles.value = [file("a.txt")];
    const toasts: string[] = [];
    const opened: string[] = [];
    const reads = vi.fn(async () => {
      e.sandboxFiles.value = [file("a.txt"), file("new.pdf")];
    });
    const tools = setupEditorTools(
      e,
      { fs: { loadSandboxFiles: reads, openFileAtLine: async (p: string) => opened.push(p) } } as never,
      { canon: (p: string) => p, pushNav: () => undefined } as never,
      { showToast: (m: string) => toasts.push(m) } as never,
      ref({ enable_editor: true }) as never,
      ref(null),
    );
    await tools.openPathFromChat("a.txt");
    expect(reads).not.toHaveBeenCalled();
    await tools.openPathFromChat("new.pdf");
    await tools.openPathFromChat("gone.txt");
    expect([opened, toasts.length]).toEqual([["a.txt", "new.pdf"], 1]);
  });
});

describe("git status, tree and log", () => {
  function mountSession(response: { current: () => Response | null }, alive: { current: boolean }) {
    const toasts: Array<[string, string | undefined]> = [];
    const session = sessionDeTest(alive.current);
    const api = setupEditorGit(
      {
        openTabs: ref<Tab[]>([]),
        models: {},
        originalFileContent: {},
        readOnlyTabs: ref(new Set<string>()),
      },
      {
        session,
        showToast: (m, t) => toasts.push([m, t]),
        http: clientSurFetch(() => response.current(), session),
        openPrompt: () => Promise.resolve(""),
        openConfirm: () => Promise.resolve(true),
      },
      {},
    );
    api.gitCurrentRepo.value = "r";
    api.gitSectionOpen.value.tree = true;
    return { api, toasts };
  }

  it.each([
    ["a 500 response", (): Response | null => json({}, 500)],
    ["no response", (): Response | null => null],
  ])("%s is shown once per list, never as an empty or stale panel without a word", async (_name, rep) => {
    const v = mountSession({ current: rep }, { current: true });
    await v.api.gitRefresh();
    await v.api.gitRefresh();
    await v.api.gitLoadTree();
    await v.api.gitLoadLog();
    await v.api.gitLoadLog();
    expect(v.toasts.map(([m]) => m)).toEqual([
      "Statut Git non actualisé. " + SUITE,
      "Arborescence Git non actualisée. " + SUITE,
      "Historique Git non actualisé. " + SUITE,
    ]);
  });

  it("after a logout nothing is shown", async () => {
    const v = mountSession({ current: () => null }, { current: false });
    await v.api.gitRefresh();
    await v.api.gitLoadTree();
    await v.api.gitLoadLog();
    await v.api.gitLoadRepos();
    expect(v.toasts).toEqual([]);
  });
});

describe("automatic save", () => {
  function mountBackup(response: { current: () => Response | null }, alive: { current: boolean }) {
    const toasts: Array<[string, string | undefined]> = [];
    const session = sessionDeTest(alive.current);
    const e = createEditorState();
    const saving = setupEditorSave(
      e,
      {
        models: { "a.py": { getValue: () => "x" } },
        registry: { ok: () => true },
        vis: { officeIsViewerPath: () => false, _isReadOnlyTab: () => false },
        disk: { fileMtimes: ref({}), fileShas: {}, fileFormats: {} },
      } as never,
      { isStreamActive: () => false } as never,
      {
        session,
        showToast: (m: string, t?: string) => toasts.push([m, t]),
        http: clientSurFetch(() => response.current(), session),
      } as never,
      ref({}),
      () => undefined,
    );
    return { saving, toasts };
  }
  const AUTO = { silent: true, force: false } as const;

  it.each([
    ["a network drop", (): Response | null => null],
    ["a 500", (): Response | null => json({}, 500)],
    ["a 503", (): Response | null => json({}, 503)],
  ])("%s during autosave shows one message per streak, not one per attempt", async (_name, rep) => {
    const v = mountBackup({ current: rep }, { current: true });
    for (let i = 0; i < 3; i++) expect(await v.saving._writeEditorContent("a.py", "x", AUTO)).toBe(false);
    expect(v.toasts).toHaveLength(1);
    expect(v.toasts[0]?.[0]).toMatch(/^Enregistrement automatique impossible\. .*administrateur/);
    expect(v.toasts[0]?.[1]).toBe("error");
  });

  it("after a logout nothing is shown", async () => {
    const v = mountBackup({ current: () => null }, { current: false });
    await v.saving._writeEditorContent("a.py", "x", AUTO);
    expect(v.toasts).toEqual([]);
  });

  it("an explicit save keeps its own message", async () => {
    const v = mountBackup({ current: () => null }, { current: true });
    await v.saving._writeEditorContent("a.py", "x", { silent: false, force: false });
    expect(v.toasts).toEqual([["Non enregistré — le contenu reste dans l'onglet", "error"]]);
  });
});

describe("live preview", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  async function launch(saved: boolean) {
    const a = setupEditorPreview(null, {
      http: clientSurFetch(() => null),
      activeTab: () => "index.html",
      splitPreview: () => true,
      save: () => Promise.resolve(saved),
    });
    a.togglePreviewLive();
    await vi.advanceTimersByTimeAsync(800);
    return a;
  }

  it("a failed save does not refresh the preview over stale content", async () => {
    expect((await launch(false)).previewKey.value).toBe(0);
  });

  it("a successful save refreshes it", async () => {
    expect((await launch(true)).previewKey.value).toBe(1);
  });
});
