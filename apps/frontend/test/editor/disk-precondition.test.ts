// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/disk-precondition.test.ts — saving with a disk precondition: body sent (sha, mtime, force), refusals 412 / 409 / 503, conflict window, network cut, autosave; history read as bytes. */
import { ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setupEditorSave } from "../../src/features/editor/saving";
import { createEditorState } from "../../src/features/editor/state";
import { SaveService } from "../../src/features/editor/save-service";
import { clientSurFetch, json } from "../aides";
import { FakeModel } from "./fake-model";

const SHA = "c".repeat(64);
const SUITE = "Réessayez, ou demandez à votre administrateur si le problème persiste.";

class VersionedModel extends FakeModel {
  getVersionId(): number {
    return 1;
  }
}

type Reply = Response | null | Promise<Response | null>;

function world(respond: (url: string, init?: RequestInit) => Reply) {
  const e = createEditorState();
  const model = new VersionedModel("contenu");
  const models: Record<string, VersionedModel> = { "a.py": model };
  e.openTabs.value = [{ path: "a.py" } as never];
  e.activeTabPath.value = "a.py";
  const toasts: Array<[string, string | undefined]> = [];
  const body: Array<Record<string, unknown>> = [];
  const f = (url: string, init?: RequestInit): Promise<Response | null> => {
    if (url === "/api/sandbox/save") body.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return Promise.resolve(respond(url, init));
  };
  const bases: unknown[][] = [];
  const disk = {
    fileMtimes: ref<Record<string, number>>({}),
    fileShas: {} as Record<string, string>,
    fileFormats: {} as Record<string, { bom: boolean }>,
    _setBase: (...a: unknown[]) => bases.push(a),
  };
  const readOnly = new Set<string>();
  const refusedBinaries = new Set<string>();
  const s = {
    models,
    registry: { ok: (p: string) => !!models[p] },
    vis: {
      officeIsViewerPath: () => false,
      _isReadOnlyTab: (p: string) => readOnly.has(p),
      _resolveFileViewMode: () => "monaco",
      _binaryRefused: refusedBinaries,
      readOnlyTabs: ref(readOnly),
      _applyActiveReadOnly: () => undefined,
    },
    disk,
    preview: { refreshPreview: () => undefined },
    git: { _gitAutoRefresh: () => undefined, explorerTab: ref("files") },
    fs: { scheduleQuotaRefresh: () => undefined, loadSandboxFiles: () => undefined },
    saveService: undefined as unknown as SaveService,
  };
  const choices: string[] = [];
  const l = {
    isStreamActive: () => false,
    scheduleDirtyRefresh: () => undefined,
    scheduleLint: () => undefined,
    updateDiffView: () => undefined,
    scheduleScmRefresh: () => undefined,
  };
  let invalid = 0;
  const ctx = {
    showToast: (m: string, t?: string) => toasts.push([m, t]),
    fetchAuth: f,
    http: clientSurFetch(f),
    openChoice: (title: string) => {
      choices.push(title);
      return Promise.resolve(null);
    },
  };
  const saving = setupEditorSave(e, s as never, l as never, ctx as never, ref({}), () => {
    invalid++;
  });
  s.saveService = new SaveService({
    read: (p) => saving.readSnapshot(p),
    write: (p, t, o) => saving._writeEditorContent(p, t, o),
    saved: () => undefined,
  });
  return {
    e,
    saving,
    disk,
    toasts,
    body,
    bases,
    choices,
    readOnly,
    refusedBinaries,
    invalid: () => invalid,
  };
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe("enregistrement : corps envoyé", () => {
  it("avec une empreinte connue : expected_sha256 seul ; sinon expected_mtime ; en force : aucune précondition", async () => {
    const w = world(() => json({ ok: true, size: 7, mtime: 5, sha256: SHA }));
    w.disk.fileMtimes.value["a.py"] = 100;
    w.disk.fileShas["a.py"] = SHA;
    await w.saving.saveEditorContentOk();
    expect(w.body[0]).toEqual({ path: "a.py", content: "contenu", expected_sha256: SHA });
    delete w.disk.fileShas["a.py"];
    await w.saving.saveEditorContentOk();
    expect(w.body[1]).toEqual({ path: "a.py", content: "contenu", expected_mtime: 100 });
    await w.saving.saveEditorContentOk({ force: true });
    expect(w.body[2]).toEqual({ path: "a.py", content: "contenu" });
  });

  it("BOM d'origine rendu en tête du contenu", async () => {
    const w = world(() => json({ ok: true, size: 7, mtime: 5, sha256: SHA }));
    w.disk.fileFormats["a.py"] = { bom: true };
    await w.saving.saveEditorContentOk();
    expect(w.body[0]?.["content"]).toBe("﻿contenu");
  });

  it("succès : base avancée sur le mtime et l'empreinte du serveur, « Sauvegardé ! »", async () => {
    const w = world(() => json({ ok: true, size: 7, mtime: 5, sha256: SHA }));
    expect(await w.saving.saveEditorContentOk()).toBe(true);
    expect(w.bases).toEqual([["a.py", 5, SHA]]);
    expect(w.toasts).toEqual([["Sauvegardé !", undefined]]);
  });

  it("succès au corps illisible : le fichier est bien écrit, empreinte recalculée sur place", async () => {
    const w = world(() => new Response("pas du json", { status: 200 }));
    expect(await w.saving.saveEditorContentOk()).toBe(true);
    expect(w.bases[0]?.[0]).toBe("a.py");
    expect(w.bases[0]?.[1]).toBeNull();
    expect(String(w.bases[0]?.[2])).toMatch(/^[0-9a-f]{64}$/);
    expect(w.toasts).toEqual([["Sauvegardé !", undefined]]);
  });
});

describe("enregistrement : refus du serveur", () => {
  it("412 : fenêtre de conflit ouverte sur le disque et présentée après la sauvegarde ; rien d'enregistré", async () => {
    const w = world(() => json({ detail: { mtime: 77, missing: false } }, 412));
    expect(await w.saving.saveEditorContentOk()).toBe(false);
    expect(w.e.diskConflicts.value["a.py"]).toEqual({ mtime: 77, missing: false });
    expect(w.choices).toEqual(["« a.py » a changé sur le disque"]);
    expect(w.bases).toEqual([]);
    expect(w.toasts).toEqual([]);
  });

  it("412 fichier supprimé : bandeau « supprimé », choix « Recréer »", async () => {
    const w = world(() => json({ detail: { missing: true } }, 412));
    await w.saving.saveEditorContentOk();
    expect(w.e.diskConflicts.value["a.py"]).toEqual({ mtime: null, missing: true });
    expect(w.choices).toEqual(["« a.py » a été supprimé du disque"]);
  });

  it("412 en autosave : conflit noté, pas de fenêtre ni de toast", async () => {
    const w = world(() => json({ detail: { mtime: 77 } }, 412));
    await w.saving.saveEditorContentOk({ silent: true });
    expect(w.e.diskConflicts.value["a.py"]).toEqual({ mtime: 77, missing: false });
    expect(w.choices).toEqual([]);
    expect(w.toasts).toEqual([]);
  });

  it("412 illisible (droits) : toast d'erreur, pas de conflit", async () => {
    const w = world(() => json({ detail: { unreadable: true } }, 412));
    await w.saving.saveEditorContentOk();
    expect(w.toasts).toEqual([["« a.py » n'est plus lisible (droits) : enregistrement refusé", "error"]]);
    expect(w.e.diskConflicts.value["a.py"]).toBeUndefined();
  });

  it("409 dossier : conflit « supprimé » et message nommé", async () => {
    const w = world(() => json({ detail: { code: "is_dir" } }, 409));
    await w.saving.saveEditorContentOk();
    expect(w.e.diskConflicts.value["a.py"]).toEqual({ mtime: null, missing: true });
    expect(w.toasts).toEqual([
      ["« a.py » : c'est désormais un dossier sur le disque — enregistrement refusé", "error"],
    ]);
  });

  it("409 nom déjà pris : le message du serveur ; 409 sans code : onglet passé en lecture seule (binaire)", async () => {
    const w = world(() => json({ detail: { code: "exists", message: "Déjà là" } }, 409));
    await w.saving.saveEditorContentOk();
    expect(w.toasts).toEqual([["Déjà là", "error"]]);
    const b = world(() => json({ detail: "Fichier binaire sur disque" }, 409));
    await b.saving.saveEditorContentOk();
    expect(b.refusedBinaries.has("a.py")).toBe(true);
    expect(b.readOnly.has("a.py")).toBe(true);
    expect(b.toasts).toEqual([["Fichier binaire sur disque", "error"]]);
  });

  it("409 with a refusal object or an unreadable body: its message, else the referral to the administrator", async () => {
    const special = world(() =>
      json({ detail: { code: "not_file", message: "Ce chemin n'est pas un fichier ordinaire" } }, 409),
    );
    await special.saving.saveEditorContentOk();
    expect(special.toasts).toEqual([["Ce chemin n'est pas un fichier ordinaire", "error"]]);
    const unreadable = world(() => new Response("conflict", { status: 409 }));
    await unreadable.saving.saveEditorContentOk();
    expect(unreadable.toasts).toEqual([["Sauvegarde refusée : demandez à votre administrateur.", "error"]]);
  });

  it("503 : conteneur invalidé et message dédié ; en autosave, un seul toast d'échec par série", async () => {
    const w = world(() => json({}, 503));
    await w.saving.saveEditorContentOk();
    expect(w.invalid()).toBe(1);
    expect(w.toasts[0]?.[0]).toMatch(/^Environnement sandbox indisponible/);
    const a = world(() => json({}, 503));
    await a.saving.saveEditorContentOk({ silent: true });
    await a.saving.saveEditorContentOk({ silent: true });
    expect(a.invalid()).toBe(2);
    expect(a.toasts).toEqual([
      ["Enregistrement automatique impossible. Vos modifications restent dans l'onglet. " + SUITE, "error"],
    ]);
  });

  it("autre 4xx : le détail du serveur, sinon « Erreur sauvegarde » ; 5xx en autosave : toast de série", async () => {
    const w = world(() => json({ detail: "Chemin interdit" }, 400));
    await w.saving.saveEditorContentOk();
    expect(w.toasts).toEqual([["Chemin interdit", "error"]]);
    const v = world(() => json({}, 400));
    await v.saving.saveEditorContentOk();
    expect(v.toasts).toEqual([["Erreur sauvegarde. " + SUITE, "error"]]);
    const a = world(() => json({}, 500));
    await a.saving.saveEditorContentOk({ silent: true });
    expect(a.toasts[0]?.[0]).toMatch(/^Enregistrement automatique impossible/);
  });

  it("coupure réseau : « Non enregistré » (un seul toast) ; en autosave, toast de série", async () => {
    const w = world(() => null);
    expect(await w.saving.saveEditorContentOk()).toBe(false);
    expect(w.toasts).toEqual([["Non enregistré — le contenu reste dans l'onglet", "error"]]);
    const a = world(() => null);
    await a.saving.saveEditorContentOk({ silent: true });
    expect(a.toasts[0]?.[0]).toMatch(/^Enregistrement automatique impossible/);
  });
});

describe("history: a version that cannot be read", () => {
  const VERSION = { sha: "d".repeat(40), exists: true } as never;
  const read = async (answer: () => Reply): Promise<Array<[string, string | undefined]>> => {
    const w = world((url) => (url.startsWith("/api/sandbox/history/blob") ? answer() : json({})));
    await w.saving.historyCompare("a.py", VERSION);
    await w.saving.historyRestore("a.py", VERSION);
    return w.toasts;
  };

  it("a server failure refers to the administrator; a lost network says so; a session end adds nothing", async () => {
    const failed = "Version illisible. " + SUITE;
    expect(await read(() => json({ detail: "Traceback (most recent call last)" }, 500))).toEqual([
      [failed, "error"],
      [failed, "error"],
    ]);
    expect(await read(() => null)).toEqual([
      ["Erreur réseau", "error"],
      ["Erreur réseau", "error"],
    ]);
    expect(await read(() => json({ detail: "x" }, 401))).toEqual([]);
  });
});
