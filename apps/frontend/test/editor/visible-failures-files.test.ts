// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/visible-failures-files.test.ts — file tree, name search, snapshots list and session history: a failed load is shown to the user, never left as a stale or blank state. */
import { nextTick, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MockInstance } from "vitest";

import { setupEditorSave } from "../../src/features/editor/saving";
import { createEditorState } from "../../src/features/editor/state";
import { setupEditorSandboxFs } from "../../src/features/editor/files";
import type { Tab, SearchResult } from "../../src/features/editor/files";
import type { TreeNode } from "../../src/features/editor/sandbox-schemas";
import { log } from "../../src/platform/log";
import { clientSurFetch } from "../aides";

const SUITE = "Réessayez, ou demandez à votre administrateur si le problème persiste.";

let warn: MockInstance;
beforeEach(() => {
  warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

type Reply = () => Response | Promise<Response> | null;

function mountFiles(response: { current: Reply }) {
  const refs = {
    sandboxFiles: ref<TreeNode[]>([]),
    sandboxQuota: ref<unknown>(null),
    isLoadingFiles: ref(false),
    sandboxSearch: ref(""),
    sandboxSearchMode: ref("name"),
    sandboxSearchResults: ref<SearchResult[]>([]),
    isSearchingSandbox: ref(false),
    sandboxFileInput: ref<HTMLInputElement | null>(null),
    sandboxFolderInput: ref<HTMLInputElement | null>(null),
    showImportMenu: ref(false),
    openTabs: ref<Tab[]>([]),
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
      http: clientSurFetch(() => response.current() as Response | null),
    },
    {},
  );
  return { api, refs, toasts };
}

describe("file tree refresh", () => {
  it("a server failure shows one error toast per streak and the tree is kept", async () => {
    const rep = { current: (): Response => json({ detail: "x" }, 500) };
    const v = mountFiles(rep);
    await v.api.loadSandboxFiles();
    await v.api.loadSandboxFiles();
    expect(v.toasts).toEqual([["Arborescence non actualisée. " + SUITE, "error"]]);
    expect(warn).toHaveBeenCalled();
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
    const v = mountFiles({ current: () => null });
    await v.api.loadSandboxFiles();
    expect(v.toasts[0]?.[1]).toBe("error");
  });

  it("a 4xx refusal is logged only", async () => {
    const v = mountFiles({ current: () => json({ detail: "no" }, 404) });
    await v.api.loadSandboxFiles();
    expect(v.toasts).toEqual([]);
  });
});

async function launchSearch(field: { value: string }): Promise<void> {
  vi.useFakeTimers();
  try {
    field.value = "abc";
    await nextTick();
    await vi.advanceTimersByTimeAsync(400);
  } finally {
    vi.useRealTimers();
  }
}

describe("name search", () => {
  it("a failed search sets the inline search error and clears the spinner", async () => {
    const v = mountFiles({ current: () => json({}, 500) });
    await launchSearch(v.refs.sandboxSearch);
    expect(v.api.searchError.value).toBe("Recherche impossible. " + SUITE);
    expect(v.refs.isSearchingSandbox.value).toBe(false);
  });

  it("a thrown error is shown too", async () => {
    const v = mountFiles({
      current: () => {
        throw new Error("boom");
      },
    });
    await launchSearch(v.refs.sandboxSearch);
    expect(v.api.searchError.value).toContain("Recherche impossible.");
  });
});

describe("snapshots list", () => {
  it("a server failure is shown once per streak", async () => {
    const rep: { current: Reply } = { current: () => json({}, 503) };
    const v = mountFiles(rep);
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
    const e = createEditorState();
    const saving = setupEditorSave(
      e,
      { models: {}, registry: { ok: () => true }, vis: {}, disk: {} } as never,
      {} as never,
      {
        showToast: (m: string) => toasts.push(m),
        http: clientSurFetch(() => json({}, 500)),
      } as never,
      ref({}),
      () => undefined,
    );
    await saving.loadHistorySession();
    expect(toasts).toEqual(["Historique indisponible. " + SUITE]);
    expect(saving.historyLoading.value).toBe(false);
  });
});

describe("journal.warnThrottled", () => {
  it("warns once per key within the interval", () => {
    vi.useFakeTimers();
    log.warnThrottled("k", "first");
    log.warnThrottled("k", "second");
    log.warnThrottled("other", "third");
    expect(warn).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(61_000);
    log.warnThrottled("k", "again");
    expect(warn).toHaveBeenCalledTimes(3);
    vi.useRealTimers();
  });
});
