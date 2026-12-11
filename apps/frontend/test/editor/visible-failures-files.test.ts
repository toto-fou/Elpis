// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/visible-failures-files.test.ts — file tree, name search, snapshots list and session history: a failed load is shown to the user, never left as a stale or blank state. */
import { nextTick, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MockInstance } from "vitest";

import { setupEditorSave } from "../../src/features/editor/enregistrement";
import { creerEtatEditeur } from "../../src/features/editor/etat";
import { setupEditorSandboxFs } from "../../src/features/editor/fichiers";
import type { Onglet, ResultatRecherche } from "../../src/features/editor/fichiers";
import type { NoeudArbre } from "../../src/features/editor/schemas-bac";
import { journal } from "../../src/platform/journal";
import { clientSurFetch } from "../aides";

const SUITE = "Réessayez, ou demandez à votre administrateur si le problème persiste.";

let avertir: MockInstance;
beforeEach(() => {
  avertir = vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

function json(corps: unknown, status = 200): Response {
  return new Response(JSON.stringify(corps), { status, headers: { "Content-Type": "application/json" } });
}

type Reponse = () => Response | Promise<Response> | null;

function monterFichiers(reponse: { current: Reponse }) {
  const refs = {
    sandboxFiles: ref<NoeudArbre[]>([]),
    sandboxQuota: ref<unknown>(null),
    isLoadingFiles: ref(false),
    sandboxSearch: ref(""),
    sandboxSearchMode: ref("name"),
    sandboxSearchResults: ref<ResultatRecherche[]>([]),
    isSearchingSandbox: ref(false),
    sandboxFileInput: ref<HTMLInputElement | null>(null),
    sandboxFolderInput: ref<HTMLInputElement | null>(null),
    showImportMenu: ref(false),
    openTabs: ref<Onglet[]>([]),
    activeTabPath: ref<string | null>(null),
    models: {},
    originalFileContent: {},
    monacoRef: { instance: null },
    showHiddenFiles: ref(false),
  };
  const toasts: Array<[string, string | undefined]> = [];
  const api = setupEditorSandboxFs(
    refs,
    {
      showToast: (m, t) => toasts.push([m, t]),
      openPrompt: () => Promise.resolve(null),
      openConfirm: () => Promise.resolve(true),
      http: clientSurFetch(() => reponse.current() as Response | null),
    },
    {},
  );
  return { api, refs, toasts };
}

describe("file tree refresh", () => {
  it("a server failure shows one error toast per streak and the tree is kept", async () => {
    const rep = { current: (): Response => json({ detail: "x" }, 500) };
    const v = monterFichiers(rep);
    await v.api.loadSandboxFiles();
    await v.api.loadSandboxFiles();
    expect(v.toasts).toEqual([["Arborescence non actualisée. " + SUITE, "error"]]);
    expect(avertir).toHaveBeenCalled();
    rep.current = () =>
      json({
        root: "work",
        folders: [
          { path: "", mtime_ns: "1", truncated: false, items: [{ name: "a", path: "a", type: "file" }] },
        ],
        gone: [],
      });
    await v.api.loadSandboxFiles();
    expect(v.refs.sandboxFiles.value.map((n) => n.path)).toEqual(["a"]);
    rep.current = () => json({}, 502);
    await v.api.loadSandboxFiles();
    expect(v.toasts).toHaveLength(2);
  });

  it("a network failure (no response) is shown", async () => {
    const v = monterFichiers({ current: () => null });
    await v.api.loadSandboxFiles();
    expect(v.toasts[0]?.[1]).toBe("error");
  });

  it("a 4xx refusal is logged only", async () => {
    const v = monterFichiers({ current: () => json({ detail: "no" }, 404) });
    await v.api.loadSandboxFiles();
    expect(v.toasts).toEqual([]);
  });
});

async function lancerRecherche(champ: { value: string }): Promise<void> {
  vi.useFakeTimers();
  try {
    champ.value = "abc";
    await nextTick();
    await vi.advanceTimersByTimeAsync(400);
  } finally {
    vi.useRealTimers();
  }
}

describe("name search", () => {
  it("a failed search sets the inline search error and clears the spinner", async () => {
    const v = monterFichiers({ current: () => json({}, 500) });
    await lancerRecherche(v.refs.sandboxSearch);
    expect(v.api.searchError.value).toBe("Recherche impossible. " + SUITE);
    expect(v.refs.isSearchingSandbox.value).toBe(false);
  });

  it("a thrown error is shown too", async () => {
    const v = monterFichiers({
      current: () => {
        throw new Error("boom");
      },
    });
    await lancerRecherche(v.refs.sandboxSearch);
    expect(v.api.searchError.value).toContain("Recherche impossible.");
  });
});

describe("snapshots list", () => {
  it("a server failure is shown once per streak", async () => {
    const rep: { current: Reponse } = { current: () => json({}, 503) };
    const v = monterFichiers(rep);
    await v.api.loadSnapshots();
    expect(v.toasts).toEqual([["Liste des instantanés non actualisée. " + SUITE, "error"]]);
    await v.api.loadSnapshots();
    expect(v.toasts).toHaveLength(1);
    rep.current = () => null;
    await v.api.loadSnapshots();
    expect(v.toasts).toHaveLength(1);
  });
});

describe("session history", () => {
  it("a failed load shows a toast", async () => {
    const toasts: string[] = [];
    const e = creerEtatEditeur();
    const enr = setupEditorSave(
      e,
      { models: {}, modeles: { ok: () => true }, vis: {}, disque: {} } as never,
      {} as never,
      {
        showToast: (m: string) => toasts.push(m),
        http: clientSurFetch(() => json({}, 500)),
      } as never,
      ref({}),
      () => undefined,
    );
    await enr.loadHistorySession();
    expect(toasts).toEqual(["Historique indisponible. " + SUITE]);
    expect(enr.historyLoading.value).toBe(false);
  });
});

describe("journal.warnThrottled", () => {
  it("warns once per key within the interval", () => {
    vi.useFakeTimers();
    journal.warnThrottled("k", "first");
    journal.warnThrottled("k", "second");
    journal.warnThrottled("other", "third");
    expect(avertir).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(61_000);
    journal.warnThrottled("k", "again");
    expect(avertir).toHaveBeenCalledTimes(3);
    vi.useRealTimers();
  });
});
