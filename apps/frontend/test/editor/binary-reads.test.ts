// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/binary-reads.test.ts — editor byte reads: X-Mtime / X-Sha256 headers of a reload, disk version of a comparison (404 = empty), first 4 KB of a hex viewer (Range, Content-Range), stream cut. */
import { ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setupEditorDisk } from "../../src/features/editor/disk";
import type { DiskConflict, AssistantCopy, DiskCallbacks } from "../../src/features/editor/disk";
import { readTextOrBinary } from "../../src/features/editor/reading";
import { setupEditorViewers } from "../../src/features/editor/viewers";
import { clientSurFetch, json } from "../aides";
import { FakeModel } from "./fake-model";

const SHA = "d".repeat(64);
const SUITE = "Réessayez, ou demandez à votre administrateur si le problème persiste.";
type Responder = (url: string, init?: RequestInit) => Response | null;

class DiskModel extends FakeModel {
  getEOL(): string {
    return "\n";
  }
  pushEOL(): void {}
}

function ctxHttp(respond: Responder) {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const f = (url: string, init?: RequestInit): Promise<Response | null> => {
    calls.push({ url, init });
    return Promise.resolve(respond(url, init));
  };
  return { calls, fetchAuth: f, http: clientSurFetch(f) };
}

function disk(respond: Responder) {
  const toasts: string[] = [];
  const table: Record<string, DiskModel> = { "a.py": new DiskModel("avant") };
  const comparisons: Array<[string, string]> = [];
  const refs = {
    openTabs: ref([{ path: "a.py" }]),
    activeTabPath: ref<string | null>("a.py"),
    isEditorDirty: ref(false),
    isDiffView: ref(false),
    diffBase: ref("saved"),
    readOnlyTabs: ref(new Set<string>()),
    diskConflicts: ref<Record<string, DiskConflict>>({}),
    assistantStash: ref<Record<string, AssistantCopy>>({}),
    user: ref<unknown>({ id: 1 }),
    showEditor: ref(true),
    models: { ok: (c: string) => !!table[c], table },
    originalFileContent: { "a.py": "avant" } as Record<string, string | undefined>,
  };
  const callbacks: DiskCallbacks = {
    url: (e) => "/api/sandbox/" + e,
    lineEndings: () => ({ LF: 0, CRLF: 1 }),
    saveInProgress: () => false,
    streamActive: () => false,
    isModified: () => false,
    viewMode: () => "monaco",
    readText: readTextOrBinary,
    minimalEdit: (m, _a, b) => {
      (m as DiskModel).text = b;
      return true;
    },
    closeTab: () => undefined,
    openOffice: () => undefined,
    openFile: () => undefined,
    applyReadOnly: () => undefined,
    updateDiff: () => undefined,
    refreshModified: () => undefined,
    refreshScm: () => undefined,
    compare: (c, t) => comparisons.push([c, t]),
    save: () => Promise.resolve(),
    relayout: () => undefined,
    gitAutoRefresh: () => undefined,
    loadQuota: () => undefined,
  };
  const c = ctxHttp(respond);
  const d = setupEditorDisk(
    refs,
    { ...c, showToast: (m: string) => toasts.push(m), openConfirm: () => Promise.resolve(true) } as never,
    callbacks,
  );
  return { d, toasts, table, comparisons, calls: c.calls };
}

afterEach(() => vi.restoreAllMocks());
beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => undefined));

describe("rechargement depuis le disque", () => {
  it("le texte et les en-têtes X-Mtime / X-Sha256 de la même réponse deviennent la base", async () => {
    const w = disk(() => new Response("nouveau", { headers: { "X-Mtime": "123.5", "X-Sha256": SHA } }));
    expect(await w.d._reloadFromDisk("a.py")).toBe(true);
    expect(w.table["a.py"]?.getValue()).toBe("nouveau");
    expect(w.d.fileMtimes.value["a.py"]).toBe(123.5);
    expect(w.d.fileShas["a.py"]).toBe(SHA);
    expect(w.calls[0]?.url).toBe("/api/sandbox/download?path=a.py");
  });

  it("un sha mal formé est ignoré, sans perdre le mtime", async () => {
    const w = disk(() => new Response("x", { headers: { "X-Mtime": "9", "X-Sha256": "zz" } }));
    await w.d._reloadFromDisk("a.py");
    expect(w.d.fileMtimes.value["a.py"]).toBe(9);
    expect(w.d.fileShas["a.py"]).toBeUndefined();
  });

  it("échec serveur ou coupure : « Rechargement impossible » (rien en silencieux), le tampon reste", async () => {
    for (const rep of [() => json({}, 500), () => null, () => json({}, 404)]) {
      const w = disk(rep);
      expect(await w.d._reloadFromDisk("a.py")).toBe(false);
      expect(w.toasts).toEqual(["Rechargement impossible. " + SUITE]);
      expect(w.table["a.py"]?.getValue()).toBe("avant");
      const q = disk(rep);
      expect(await q.d._reloadFromDisk("a.py", { quiet: true })).toBe(false);
      expect(q.toasts).toEqual([]);
    }
  });

  it("un binaire n'est pas chargé dans le tampon", async () => {
    const w = disk(() => new Response(new Blob([new Uint8Array([0, 1, 2, 0, 0, 0])])));
    expect(await w.d._reloadFromDisk("a.py")).toBe(false);
    expect(w.table["a.py"]?.getValue()).toBe("avant");
  });
});

describe("version disque d'une comparaison", () => {
  it("lue telle quelle ; 404 : fichier absent = texte vide ; autre échec : « Version disque illisible »", async () => {
    const ok = disk(() => new Response("sur disque"));
    await ok.d.conflictCompare("a.py");
    expect(ok.comparisons).toEqual([["a.py", "sur disque"]]);
    const absent = disk(() => json({}, 404));
    await absent.d.conflictCompare("a.py");
    expect(absent.comparisons).toEqual([["a.py", ""]]);
    for (const rep of [() => json({}, 500), () => null]) {
      const w = disk(rep);
      await w.d.conflictCompare("a.py");
      expect(w.comparisons).toEqual([]);
      expect(w.toasts).toEqual(["Version disque illisible"]);
    }
  });
});

function viewers(respond: Responder) {
  const toasts: string[] = [];
  const refs = {
    openTabs: ref([{ path: "b.bin" }]),
    activeTabPath: ref<string | null>("b.bin"),
    settings: ref({ enable_editor: true }),
    showEditor: ref(true),
    features: ref({ office_preview: true }),
    monacoRef: { instance: null },
  };
  const c = ctxHttp(respond);
  const v = setupEditorViewers(refs, { ...c, showToast: (m: string) => toasts.push(m) } as never, {
    url: (e) => "/api/sandbox/" + e,
    closeTab: () => undefined,
    openFile: () => Promise.resolve(),
    setMtime: () => undefined,
    canonical: (p) => p,
  });
  return { v, toasts, calls: c.calls };
}

describe("visionneuse hexadécimale", () => {
  it("demande les 4 premiers Ko ; la taille totale vient de Content-Range", async () => {
    const w = viewers(
      () =>
        new Response(new Uint8Array(4096).fill(65), {
          status: 206,
          headers: { "Content-Range": "bytes 0-4095/123456" },
        }),
    );
    await w.v._openHex("b.bin");
    expect(new Headers(w.calls[0]?.init?.headers).get("Range")).toBe("bytes=0-4095");
    expect(w.v.hexViewerData.value?.size).toBe(123456);
    expect(w.v.hexViewerData.value?.bytes.length).toBe(4096);
    expect(w.v.hexViewerLoading.value).toBe(false);
  });

  it("serveur sans Range (200) : la taille vient de Content-Length, sinon des octets reçus ; flux coupé à 4096", async () => {
    const a = viewers(
      () => new Response(new Uint8Array(100), { status: 200, headers: { "Content-Length": "100" } }),
    );
    await a.v._openHex("b.bin");
    expect(a.v.hexViewerData.value?.size).toBe(100);
    const b = viewers(() => new Response(new Uint8Array(10_000).fill(1)));
    await b.v._openHex("b.bin");
    expect(b.v.hexViewerData.value?.bytes.length).toBe(4096);
  });

  it("échec : message d'erreur, le chargement est levé", async () => {
    const a = viewers(() => json({}, 500));
    await a.v._openHex("b.bin");
    expect(a.toasts).toEqual(["Lecture binaire échouée. " + SUITE]);
    expect(a.v.hexViewerLoading.value).toBe(false);
    expect(a.v.hexViewerData.value).toBeNull();
    const b = viewers(() => null);
    await b.v._openHex("b.bin");
    expect(b.toasts.at(-1)).toBe("Lecture binaire échouée. " + SUITE);
  });
});
