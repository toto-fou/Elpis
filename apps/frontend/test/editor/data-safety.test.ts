// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/data-safety.test.ts — unsaved work: a failed or partial recovery copy is announced, an unrestored buffer stays stored, a failed scheduled save is shown once, and a logged-out session shows no failure. */
import { ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { applyEdit } from "../../src/features/editor/model-writing";
import { setupEditorSandboxFs } from "../../src/features/editor/files";
import type { Tab, SearchResult } from "../../src/features/editor/files";
import { SaveService } from "../../src/features/editor/save-service";
import { setupEditorRescue } from "../../src/features/editor/rescue";
import type { TreeNode } from "../../src/features/editor/sandbox-schemas";
import { FakeModel } from "./fake-model";
import { COMPTE_A, clientSurFetch, sessionDeTest } from "../aides";

const KEY = "elpis.editor.rescue.alice";

/** In-memory storage; a value longer than `limite` is refused like a full quota. */
function fakeStorage(limit = Infinity) {
  const data = new Map<string, string>();
  const storage = {
    getItem: (k: string): string | null => data.get(k) ?? null,
    setItem: (k: string, v: string): void => {
      if (v.length > limit) throw new DOMException("full", "QuotaExceededError");
      data.set(k, v);
    },
    removeItem: (k: string): void => {
      data.delete(k);
    },
  };
  return { storage, data };
}

let stock = fakeStorage();
beforeEach(() => {
  stock = fakeStorage();
  vi.stubGlobal("localStorage", stock.storage);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function world(options: { openFailed?: string[] } = {}) {
  const table: Record<string, FakeModel> = {};
  const original: Record<string, string> = {};
  const toasts: Array<[string, string | undefined]> = [];
  const refs = {
    user: ref<{ username?: string } | null>({ username: "alice" }),
    openTabs: ref<Array<{ path: string }>>([]),
    activeTabPath: ref<string | null>(null),
    isEditorDirty: ref(false),
    models: { ok: (p: string) => !!table[p] && !table[p].released, table },
    fileShas: {} as Record<string, string>,
    fileMtimes: ref<Record<string, number>>({}),
    fileFormats: {} as Record<string, { bom: boolean }>,
  };
  const open = (p: string, text: string): FakeModel => {
    const m = new FakeModel(text);
    table[p] = m;
    original[p] = "";
    refs.openTabs.value.push({ path: p });
    return m;
  };
  const s = setupEditorRescue(refs, {
    isDirty: (p) => !!table[p] && table[p].getValue() !== original[p],
    readOnly: () => false,
    openFile: (p) => {
      if (options.openFailed?.includes(p)) return Promise.reject(new Error("gone"));
      if (!table[p]) table[p] = new FakeModel("disque");
      return Promise.resolve();
    },
    minimalEdit: (m, a, b) => applyEdit(m as FakeModel, a, b),
    setBase: () => undefined,
    confirm: () => Promise.resolve(true),
    refreshDirty: () => undefined,
    toast: (m, t) => toasts.push([m, t]),
  });
  return { s, open, toasts, table };
}

describe("recovery copy at session end", () => {
  it("a storage refusal is reported with the failed paths and an error toast", () => {
    const w = world();
    w.open("a.py", "x");
    stock = fakeStorage(0);
    vi.stubGlobal("localStorage", stock.storage);
    const r = w.s.rescueDirtyBuffers();
    expect(r).toEqual({ saved: 0, failed: ["a.py"] });
    expect(w.toasts).toEqual([
      [expect.stringMatching(/^Modifications non enregistrées : copie de secours impossible\./), "error"],
    ]);
  });

  it("a buffer over the size cap is reported and the others are kept", () => {
    const w = world();
    w.open("small.py", "petit");
    w.open("big.py", "x".repeat(3 * 1024 * 1024 + 1));
    const r = w.s.rescueDirtyBuffers();
    expect(r).toEqual({ saved: 1, failed: ["big.py"] });
    const guard = JSON.parse(stock.data.get(KEY) ?? "[]") as Array<{ path: string }>;
    expect(guard.map((t) => t.path)).toEqual(["small.py"]);
    expect(w.toasts).toHaveLength(1);
  });

  it("when the whole set is refused, what fits is still stored", () => {
    const w = world();
    w.open("a.py", "aaaa");
    w.open("b.py", "b".repeat(80));
    stock = fakeStorage(200);
    vi.stubGlobal("localStorage", stock.storage);
    const r = w.s.rescueDirtyBuffers();
    expect(r.saved).toBe(1);
    expect(r.failed).toEqual(["b.py"]);
  });

  it("everything stored: no failure toast", () => {
    const w = world();
    w.open("a.py", "x");
    expect(w.s.rescueDirtyBuffers()).toEqual({ saved: 1, failed: [] });
    expect(w.toasts).toEqual([]);
  });
});

describe("restoration of recovered buffers", () => {
  it("a buffer that cannot be reopened stays stored and is announced", async () => {
    const before = world();
    before.open("a.py", "va");
    before.open("b.py", "vb");
    before.s.rescueDirtyBuffers();
    const after = world({ openFailed: ["b.py"] });
    await after.s._maybeRestoreRescued();
    expect(after.table["a.py"]?.getValue()).toBe("va");
    const restes = JSON.parse(stock.data.get(KEY) ?? "[]") as Array<{ path: string }>;
    expect(restes.map((t) => t.path)).toEqual(["b.py"]);
    expect(after.toasts.some(([m, t]) => /^1 fichier non restauré/.test(m) && t === "error")).toBe(true);
  });

  it("a buffer the model refuses stays stored", async () => {
    const before = world();
    before.open("a.py", "va");
    before.s.rescueDirtyBuffers();
    const after = world();
    const m = new FakeModel("disque");
    m.pushEditOperations = () => {
      throw new Error("refused");
    };
    after.table["a.py"] = m;
    await after.s._maybeRestoreRescued();
    expect(stock.data.has(KEY)).toBe(true);
    expect(after.toasts.some(([mess]) => /non restauré/.test(mess))).toBe(true);
  });

  it("a full restoration removes the key", async () => {
    const before = world();
    before.open("a.py", "va");
    before.s.rescueDirtyBuffers();
    await world().s._maybeRestoreRescued();
    expect(stock.data.has(KEY)).toBe(false);
  });
});

describe("scheduled save", () => {
  it("a failing deadline is reported once per streak", async () => {
    const onFailure = vi.fn();
    let failed = true;
    const s = new SaveService({
      read: () => null,
      write: () => Promise.resolve(true),
      saved: () => undefined,
      due: () => (failed ? Promise.reject(new Error("x")) : Promise.resolve()),
      schedule: (r) => {
        r();
        return 1;
      },
      cancel: () => undefined,
      onFailure,
    });
    s.schedule("p", "a.py", 10);
    s.schedule("p", "a.py", 10);
    await new Promise((r) => setTimeout(r, 0));
    expect(onFailure).toHaveBeenCalledTimes(1);
    failed = false;
    s.schedule("p", "a.py", 10);
    await new Promise((r) => setTimeout(r, 0));
    failed = true;
    s.schedule("p", "a.py", 10);
    await new Promise((r) => setTimeout(r, 0));
    expect(onFailure).toHaveBeenCalledTimes(2);
  });
});

describe("failures after a logout", () => {
  it("a null tree response on a dead session shows no toast", async () => {
    const toasts: string[] = [];
    const session = sessionDeTest(false);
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
    const api = setupEditorSandboxFs(
      refs,
      {
        session,
        showToast: (m) => toasts.push(m),
        openPrompt: () => Promise.resolve(null),
        openConfirm: () => Promise.resolve(true),
        http: clientSurFetch(() => null, session),
      },
      {},
    );
    await api.loadSandboxFiles();
    await api.loadSnapshots();
    expect(toasts).toEqual([]);
    session.open(COMPTE_A);
    await api.loadSandboxFiles();
    expect(toasts).toHaveLength(1);
  });
});
