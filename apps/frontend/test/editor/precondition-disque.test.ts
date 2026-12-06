// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/precondition-disque.test.ts — enregistrement avec précondition disque : corps envoyé (sha, mtime, force), refus 412 / 409 / 503, fenêtre de conflit, coupure réseau, autosave ; lecture de l'historique en octets. */
import { ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setupEditorSave } from "../../src/features/editor/enregistrement";
import { creerEtatEditeur } from "../../src/features/editor/etat";
import { ServiceSauvegarde } from "../../src/features/editor/sauvegarde";
import { clientSurFetch, json } from "../aides";
import { FauxModele } from "./faux-modele";

const SHA = "c".repeat(64);
const SUITE = "Réessayez, ou demandez à votre administrateur si le problème persiste.";

class ModeleVersionne extends FauxModele {
  getVersionId(): number {
    return 1;
  }
}

type Reponse = Response | null | Promise<Response | null>;

function monde(repond: (url: string, init?: RequestInit) => Reponse) {
  const e = creerEtatEditeur();
  const modele = new ModeleVersionne("contenu");
  const models: Record<string, ModeleVersionne> = { "a.py": modele };
  e.openTabs.value = [{ path: "a.py" } as never];
  e.activeTabPath.value = "a.py";
  const toasts: Array<[string, string | undefined]> = [];
  const corps: Array<Record<string, unknown>> = [];
  const f = (url: string, init?: RequestInit): Promise<Response | null> => {
    if (url === "/api/sandbox/save") corps.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return Promise.resolve(repond(url, init));
  };
  const bases: unknown[][] = [];
  const disque = {
    fileMtimes: ref<Record<string, number>>({}),
    fileShas: {} as Record<string, string>,
    fileFormats: {} as Record<string, { bom: boolean }>,
    _setBase: (...a: unknown[]) => bases.push(a),
  };
  const lectureSeule = new Set<string>();
  const binairesRefuses = new Set<string>();
  const s = {
    models,
    modeles: { ok: (p: string) => !!models[p] },
    vis: {
      officeIsViewerPath: () => false,
      _isReadOnlyTab: (p: string) => lectureSeule.has(p),
      _resolveFileViewMode: () => "monaco",
      _binaryRefused: binairesRefuses,
      readOnlyTabs: ref(lectureSeule),
      _applyActiveReadOnly: () => undefined,
    },
    disque,
    apercu: { refreshPreview: () => undefined },
    git: { _gitAutoRefresh: () => undefined, explorerTab: ref("files") },
    fs: { scheduleQuotaRefresh: () => undefined, loadSandboxFiles: () => undefined },
    sauvegarde: undefined as unknown as ServiceSauvegarde,
  };
  const choix: string[] = [];
  const l = {
    isStreamActive: () => false,
    scheduleDirtyRefresh: () => undefined,
    scheduleLint: () => undefined,
    updateDiffView: () => undefined,
    scheduleScmRefresh: () => undefined,
  };
  let invalide = 0;
  const ctx = {
    showToast: (m: string, t?: string) => toasts.push([m, t]),
    fetchAuth: f,
    http: clientSurFetch(f),
    openChoice: (titre: string) => {
      choix.push(titre);
      return Promise.resolve(null);
    },
  };
  const enr = setupEditorSave(e, s as never, l as never, ctx as never, ref({}), () => {
    invalide++;
  });
  s.sauvegarde = new ServiceSauvegarde({
    lire: (p) => enr.lireInstantane(p),
    ecrire: (p, t, o) => enr._writeEditorContent(p, t, o),
    enregistre: () => undefined,
  });
  return {
    e,
    enr,
    disque,
    toasts,
    corps,
    bases,
    choix,
    lectureSeule,
    binairesRefuses,
    invalide: () => invalide,
  };
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe("enregistrement : corps envoyé", () => {
  it("avec une empreinte connue : expected_sha256 seul ; sinon expected_mtime ; en force : aucune précondition", async () => {
    const w = monde(() => json({ ok: true, size: 7, mtime: 5, sha256: SHA }));
    w.disque.fileMtimes.value["a.py"] = 100;
    w.disque.fileShas["a.py"] = SHA;
    await w.enr.saveEditorContentOk();
    expect(w.corps[0]).toEqual({ path: "a.py", content: "contenu", expected_sha256: SHA });
    delete w.disque.fileShas["a.py"];
    await w.enr.saveEditorContentOk();
    expect(w.corps[1]).toEqual({ path: "a.py", content: "contenu", expected_mtime: 100 });
    await w.enr.saveEditorContentOk({ force: true });
    expect(w.corps[2]).toEqual({ path: "a.py", content: "contenu" });
  });

  it("BOM d'origine rendu en tête du contenu", async () => {
    const w = monde(() => json({ ok: true, size: 7, mtime: 5, sha256: SHA }));
    w.disque.fileFormats["a.py"] = { bom: true };
    await w.enr.saveEditorContentOk();
    expect(w.corps[0]?.["content"]).toBe("﻿contenu");
  });

  it("succès : base avancée sur le mtime et l'empreinte du serveur, « Sauvegardé ! »", async () => {
    const w = monde(() => json({ ok: true, size: 7, mtime: 5, sha256: SHA }));
    expect(await w.enr.saveEditorContentOk()).toBe(true);
    expect(w.bases).toEqual([["a.py", 5, SHA]]);
    expect(w.toasts).toEqual([["Sauvegardé !", undefined]]);
  });

  it("succès au corps illisible : le fichier est bien écrit, empreinte recalculée sur place", async () => {
    const w = monde(() => new Response("pas du json", { status: 200 }));
    expect(await w.enr.saveEditorContentOk()).toBe(true);
    expect(w.bases[0]?.[0]).toBe("a.py");
    expect(w.bases[0]?.[1]).toBeNull();
    expect(String(w.bases[0]?.[2])).toMatch(/^[0-9a-f]{64}$/);
    expect(w.toasts).toEqual([["Sauvegardé !", undefined]]);
  });
});

describe("enregistrement : refus du serveur", () => {
  it("412 : fenêtre de conflit ouverte sur le disque et présentée après la sauvegarde ; rien d'enregistré", async () => {
    const w = monde(() => json({ detail: { mtime: 77, missing: false } }, 412));
    expect(await w.enr.saveEditorContentOk()).toBe(false);
    expect(w.e.diskConflicts.value["a.py"]).toEqual({ mtime: 77, missing: false });
    expect(w.choix).toEqual(["« a.py » a changé sur le disque"]);
    expect(w.bases).toEqual([]);
    expect(w.toasts).toEqual([]);
  });

  it("412 fichier supprimé : bandeau « supprimé », choix « Recréer »", async () => {
    const w = monde(() => json({ detail: { missing: true } }, 412));
    await w.enr.saveEditorContentOk();
    expect(w.e.diskConflicts.value["a.py"]).toEqual({ mtime: null, missing: true });
    expect(w.choix).toEqual(["« a.py » a été supprimé du disque"]);
  });

  it("412 en autosave : conflit noté, pas de fenêtre ni de toast", async () => {
    const w = monde(() => json({ detail: { mtime: 77 } }, 412));
    await w.enr.saveEditorContentOk({ silent: true });
    expect(w.e.diskConflicts.value["a.py"]).toEqual({ mtime: 77, missing: false });
    expect(w.choix).toEqual([]);
    expect(w.toasts).toEqual([]);
  });

  it("412 illisible (droits) : toast d'erreur, pas de conflit", async () => {
    const w = monde(() => json({ detail: { unreadable: true } }, 412));
    await w.enr.saveEditorContentOk();
    expect(w.toasts).toEqual([["« a.py » n'est plus lisible (droits) : enregistrement refusé", "error"]]);
    expect(w.e.diskConflicts.value["a.py"]).toBeUndefined();
  });

  it("409 dossier : conflit « supprimé » et message nommé", async () => {
    const w = monde(() => json({ detail: { code: "is_dir" } }, 409));
    await w.enr.saveEditorContentOk();
    expect(w.e.diskConflicts.value["a.py"]).toEqual({ mtime: null, missing: true });
    expect(w.toasts).toEqual([
      ["« a.py » : c'est désormais un dossier sur le disque — enregistrement refusé", "error"],
    ]);
  });

  it("409 nom déjà pris : le message du serveur ; 409 sans code : onglet passé en lecture seule (binaire)", async () => {
    const w = monde(() => json({ detail: { code: "exists", message: "Déjà là" } }, 409));
    await w.enr.saveEditorContentOk();
    expect(w.toasts).toEqual([["Déjà là", "error"]]);
    const b = monde(() => json({ detail: "Fichier binaire sur disque" }, 409));
    await b.enr.saveEditorContentOk();
    expect(b.binairesRefuses.has("a.py")).toBe(true);
    expect(b.lectureSeule.has("a.py")).toBe(true);
    expect(b.toasts).toEqual([["Fichier binaire sur disque", "error"]]);
  });

  it("409 with a refusal object or an unreadable body: its message, else the referral to the administrator", async () => {
    const special = monde(() =>
      json({ detail: { code: "not_file", message: "Ce chemin n'est pas un fichier ordinaire" } }, 409),
    );
    await special.enr.saveEditorContentOk();
    expect(special.toasts).toEqual([["Ce chemin n'est pas un fichier ordinaire", "error"]]);
    const unreadable = monde(() => new Response("conflict", { status: 409 }));
    await unreadable.enr.saveEditorContentOk();
    expect(unreadable.toasts).toEqual([["Sauvegarde refusée : demandez à votre administrateur.", "error"]]);
  });

  it("503 : conteneur invalidé et message dédié ; en autosave, un seul toast d'échec par série", async () => {
    const w = monde(() => json({}, 503));
    await w.enr.saveEditorContentOk();
    expect(w.invalide()).toBe(1);
    expect(w.toasts[0]?.[0]).toMatch(/^Environnement sandbox indisponible/);
    const a = monde(() => json({}, 503));
    await a.enr.saveEditorContentOk({ silent: true });
    await a.enr.saveEditorContentOk({ silent: true });
    expect(a.invalide()).toBe(2);
    expect(a.toasts).toEqual([
      ["Enregistrement automatique impossible. Vos modifications restent dans l'onglet. " + SUITE, "error"],
    ]);
  });

  it("autre 4xx : le détail du serveur, sinon « Erreur sauvegarde » ; 5xx en autosave : toast de série", async () => {
    const w = monde(() => json({ detail: "Chemin interdit" }, 400));
    await w.enr.saveEditorContentOk();
    expect(w.toasts).toEqual([["Chemin interdit", "error"]]);
    const v = monde(() => json({}, 400));
    await v.enr.saveEditorContentOk();
    expect(v.toasts).toEqual([["Erreur sauvegarde. " + SUITE, "error"]]);
    const a = monde(() => json({}, 500));
    await a.enr.saveEditorContentOk({ silent: true });
    expect(a.toasts[0]?.[0]).toMatch(/^Enregistrement automatique impossible/);
  });

  it("coupure réseau : « Non enregistré » (un seul toast) ; en autosave, toast de série", async () => {
    const w = monde(() => null);
    expect(await w.enr.saveEditorContentOk()).toBe(false);
    expect(w.toasts).toEqual([["Non enregistré — le contenu reste dans l'onglet", "error"]]);
    const a = monde(() => null);
    await a.enr.saveEditorContentOk({ silent: true });
    expect(a.toasts[0]?.[0]).toMatch(/^Enregistrement automatique impossible/);
  });
});

describe("history: a version that cannot be read", () => {
  const VERSION = { sha: "d".repeat(40), exists: true } as never;
  const read = async (answer: () => Reponse): Promise<Array<[string, string | undefined]>> => {
    const w = monde((url) => (url.startsWith("/api/sandbox/history/blob") ? answer() : json({})));
    await w.enr.historyCompare("a.py", VERSION);
    await w.enr.historyRestore("a.py", VERSION);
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
