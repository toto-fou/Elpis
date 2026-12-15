// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/disk.test.ts — synchronisation disque : modification externe pendant une saisie (bandeau, jamais d'écrasement), onglet propre rechargé par opérations d'édition, fichier supprimé, base avancée sur sha identique, minuteries libérées. */
import { ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setupEditorDisk } from "../../src/features/editor/disk";
import type { DiskConflict, AssistantCopy, DiskCallbacks } from "../../src/features/editor/disk";
import { replaceContent } from "../../src/features/editor/model-writing";
import { clientSurFetch, json } from "../aides";
import { FakeModel } from "./fake-model";

class DiskModel extends FakeModel {
  getEOL(): string {
    return "\n";
  }
  pushEOL(): void {}
}

const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);

function world() {
  const table: Record<string, DiskModel> = {};
  const original: Record<string, string | undefined> = {};
  const disk = new Map<string, string>();
  const verifications: unknown[] = [];
  let stale: unknown[] = [];
  const closed: string[] = [];
  const toasts: string[] = [];
  const fetchAuth = vi.fn((url: string, init?: RequestInit): Promise<Response | null> => {
    if (url === "/api/sandbox/check-mtimes") {
      verifications.push(JSON.parse(String(init?.body)));
      return Promise.resolve(json({ stale, truncated: false }));
    }
    const path = decodeURIComponent(url.split("path=")[1] ?? "");
    const r = new Response(disk.get(path) ?? "", { headers: { "X-Mtime": "200", "X-Sha256": SHA_B } });
    return Promise.resolve(r);
  });
  const refs = {
    openTabs: ref([{ path: "a.py" }, { path: "b.py" }]),
    activeTabPath: ref<string | null>("a.py"),
    isEditorDirty: ref(false),
    isDiffView: ref(false),
    diffBase: ref("saved"),
    readOnlyTabs: ref(new Set<string>()),
    diskConflicts: ref<Record<string, DiskConflict>>({}),
    assistantStash: ref<Record<string, AssistantCopy>>({}),
    user: ref<unknown>({ id: 1 }),
    showEditor: ref(true),
    models: { ok: (c: string) => !!table[c] && !table[c].released, table },
    originalFileContent: original,
  };
  const callbacks: DiskCallbacks = {
    url: (e) => "/api/sandbox/" + e,
    lineEndings: () => ({ LF: 0, CRLF: 1 }),
    saveInProgress: () => false,
    streamActive: () => false,
    isModified: (c) => !!table[c] && table[c].getValue() !== original[c],
    viewMode: () => "monaco",
    readText: async (res) => ({ text: await res.text(), eol: "lf" }),
    minimalEdit: (m, _a, b) => replaceContent(m as DiskModel, b),
    closeTab: (c) => closed.push(c),
    openOffice: () => undefined,
    openFile: () => undefined,
    applyReadOnly: () => undefined,
    updateDiff: () => undefined,
    refreshModified: () => undefined,
    refreshScm: () => undefined,
    compare: () => undefined,
    save: () => Promise.resolve(),
    relayout: () => undefined,
    gitAutoRefresh: () => undefined,
    loadQuota: () => undefined,
  };
  const d = setupEditorDisk(
    refs,
    {
      http: clientSurFetch(fetchAuth),
      showToast: (m) => toasts.push(m),
      openConfirm: () => Promise.resolve(true),
    },
    callbacks,
  );
  const open = (c: string, t: string): DiskModel => {
    const m = new DiskModel(t);
    table[c] = m;
    original[c] = t;
    disk.set(c, t);
    d._setBase(c, 100, SHA_A);
    return m;
  };
  return {
    d,
    refs,
    table,
    disk,
    verifications,
    closed,
    toasts,
    fetchAuth,
    open,
    stale: (l: unknown[]) => {
      stale = l;
    },
  };
}

let current: ReturnType<typeof world> | null = null;
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  current?.d.disposeDisk();
  current = null;
  vi.useRealTimers();
});

describe("synchronisation avec le disque", () => {
  it("modification externe pendant une saisie : bandeau de conflit, le tampon n'est jamais écrasé", async () => {
    const w = (current = world());
    const a = w.open("a.py", "v1");
    replaceContent(a, "v1 + frappe");
    w.disk.set("a.py", "v2 disque");
    w.stale([{ path: "a.py", new_mtime: 200, sha256: SHA_B, size: 9 }]);
    await w.d._checkExternalMods();
    expect(a.getValue()).toBe("v1 + frappe");
    expect(a.setValues).toBe(0);
    expect(w.refs.diskConflicts.value["a.py"]).toEqual({ mtime: 200, missing: false });
    expect(w.d.activeBanner.value).toEqual({ kind: "disk", path: "a.py" });
    // Même identité disque au sondage suivant : rien de nouveau.
    await w.d._checkExternalMods();
    expect(w.fetchAuth.mock.calls.filter((c) => String(c[0]).includes("download"))).toHaveLength(0);
  });

  it("onglet propre : rechargé en silence par opérations d'édition, base et référence adoptées", async () => {
    const w = (current = world());
    const b = w.open("b.py", "l1\nl2\n");
    w.disk.set("b.py", "l1\nl2 modifiée\n");
    w.stale([{ path: "b.py", new_mtime: 200, sha256: SHA_B, size: 14 }]);
    await w.d._checkExternalMods();
    await vi.waitFor(() => expect(b.getValue()).toBe("l1\nl2 modifiée\n"));
    expect(b.setValues).toBe(0);
    expect(w.d.fileShas["b.py"]).toBe(SHA_B);
    expect(w.d.fileMtimes.value["b.py"]).toBe(200);
    expect(w.refs.diskConflicts.value["b.py"]).toBeUndefined();
  });

  it("saisie pendant le téléchargement d'un rechargement silencieux : bandeau au lieu d'écraser", async () => {
    const w = (current = world());
    const a = w.open("a.py", "v1");
    w.disk.set("a.py", "v2");
    const read = w.fetchAuth.getMockImplementation();
    w.fetchAuth.mockImplementation((url, init) => {
      if (String(url).includes("download")) replaceContent(a, "v1 tapé");
      return read ? read(url, init) : Promise.resolve(null);
    });
    expect(await w.d._reloadFromDisk("a.py", { quiet: true })).toBe(false);
    expect(a.getValue()).toBe("v1 tapé");
    expect(w.refs.diskConflicts.value["a.py"]?.missing).toBe(false);
  });

  it("fichier supprimé : onglet propre fermé avec un seul message, onglet modifié gardé sous bandeau", async () => {
    const w = (current = world());
    w.open("a.py", "x");
    const b = w.open("b.py", "y");
    replaceContent(b, "y modifié");
    w.stale([
      { path: "a.py", missing: true },
      { path: "b.py", missing: true },
    ]);
    await w.d._checkExternalMods();
    expect(w.closed).toEqual(["a.py"]);
    expect(w.toasts).toEqual(["« a.py » n'existe plus sur le disque : onglet fermé"]);
    expect(w.refs.diskConflicts.value["b.py"]).toEqual({ mtime: null, missing: true });
  });

  it("date seule changée (même sha) : base avancée sans conflit", async () => {
    const w = (current = world());
    const a = w.open("a.py", "x");
    replaceContent(a, "x modifié");
    w.stale([{ path: "a.py", new_mtime: 300, sha256: SHA_A, size: 5 }]);
    await w.d._checkExternalMods();
    expect(w.d.fileMtimes.value["a.py"]).toBe(300);
    expect(w.refs.diskConflicts.value).toEqual({});
  });

  it("le sondage, la vérification différée et l'écoute du focus sont libérés", async () => {
    const w = (current = world());
    w.open("a.py", "x");
    w.d._startMtimeChecks();
    w.d.checkExternalModsSoon(50);
    w.d.disposeDisk();
    await vi.advanceTimersByTimeAsync(60_000);
    window.dispatchEvent(new Event("focus"));
    expect(w.verifications).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("rechargement refusé par le modèle", () => {
  it("a failed reload keeps the old base and the conflict, and says so", async () => {
    const w = (current = world());
    const a = w.open("a.py", "v1");
    replaceContent(a, "v1 + frappe");
    w.refs.diskConflicts.value = { "a.py": { mtime: 150, missing: false } };
    w.disk.set("a.py", "v2 disque");
    a.pushEditOperations = () => {
      throw new Error("refused");
    };
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await w.d._reloadFromDisk("a.py")).toBe(false);
    consoleWarn.mockRestore();
    // The base a later save sends as precondition is still the old one: the server will report the conflict.
    expect(w.d.fileMtimes.value["a.py"]).toBe(100);
    expect(w.d.fileShas["a.py"]).toBe(SHA_A);
    expect(w.refs.diskConflicts.value["a.py"]).toEqual({ mtime: 150, missing: false });
    expect(w.toasts.at(-1)).toMatch(/^Rechargement impossible\. .*administrateur/);
  });

  it("restoring the assistant copy keeps it when the model refuses", () => {
    const w = (current = world());
    const a = w.open("a.py", "v1");
    w.refs.assistantStash.value = { "a.py": { content: "copie" } as AssistantCopy };
    a.pushEditOperations = () => {
      throw new Error("refused");
    };
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    w.d.stashRestore("a.py");
    consoleWarn.mockRestore();
    expect(w.refs.assistantStash.value["a.py"]).toBeDefined();
    expect(w.toasts.at(-1)).toMatch(/^Restauration impossible\./);
  });
});
