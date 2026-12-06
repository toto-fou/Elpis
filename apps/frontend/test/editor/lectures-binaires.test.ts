// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/lectures-binaires.test.ts — lectures d'octets de l'éditeur : en-têtes X-Mtime / X-Sha256 d'un rechargement, version disque d'une comparaison (404 = vide), 4 premiers Ko d'une visionneuse hexadécimale (Range, Content-Range), coupure du flux. */
import { ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setupEditorDisk } from "../../src/features/editor/disque";
import type { ConflitDisque, CopieAssistant, RappelsDisque } from "../../src/features/editor/disque";
import { lireTexteOuBinaire } from "../../src/features/editor/lecture";
import { setupEditorViewers } from "../../src/features/editor/visionneuses";
import { clientSurFetch, json } from "../aides";
import { FauxModele } from "./faux-modele";

const SHA = "d".repeat(64);
const SUITE = "Réessayez, ou demandez à votre administrateur si le problème persiste.";
type Repond = (url: string, init?: RequestInit) => Response | null;

class ModeleDisque extends FauxModele {
  getEOL(): string {
    return "\n";
  }
  pushEOL(): void {}
}

function ctxHttp(repond: Repond) {
  const appels: Array<{ url: string; init: RequestInit | undefined }> = [];
  const f = (url: string, init?: RequestInit): Promise<Response | null> => {
    appels.push({ url, init });
    return Promise.resolve(repond(url, init));
  };
  return { appels, fetchAuth: f, http: clientSurFetch(f) };
}

function disque(repond: Repond) {
  const toasts: string[] = [];
  const table: Record<string, ModeleDisque> = { "a.py": new ModeleDisque("avant") };
  const comparaisons: Array<[string, string]> = [];
  const refs = {
    openTabs: ref([{ path: "a.py" }]),
    activeTabPath: ref<string | null>("a.py"),
    isEditorDirty: ref(false),
    isDiffView: ref(false),
    diffBase: ref("saved"),
    readOnlyTabs: ref(new Set<string>()),
    diskConflicts: ref<Record<string, ConflitDisque>>({}),
    assistantStash: ref<Record<string, CopieAssistant>>({}),
    user: ref<unknown>({ id: 1 }),
    showEditor: ref(true),
    modeles: { ok: (c: string) => !!table[c], table },
    originalFileContent: { "a.py": "avant" } as Record<string, string | undefined>,
  };
  const rappels: RappelsDisque = {
    url: (e) => "/api/sandbox/" + e,
    finsDeLigne: () => ({ LF: 0, CRLF: 1 }),
    enregistrementEnCours: () => false,
    fluxActif: () => false,
    estModifie: () => false,
    modeVue: () => "monaco",
    lireTexte: lireTexteOuBinaire,
    editionMinimale: (m, _a, b) => {
      (m as ModeleDisque).texte = b;
      return true;
    },
    fermerOnglet: () => undefined,
    ouvrirOffice: () => undefined,
    ouvrirFichier: () => undefined,
    appliquerLectureSeule: () => undefined,
    majDiff: () => undefined,
    rafraichirModifies: () => undefined,
    rafraichirScm: () => undefined,
    comparer: (c, t) => comparaisons.push([c, t]),
    enregistrer: () => Promise.resolve(),
    mettreEnPage: () => undefined,
    gitAutoRefresh: () => undefined,
    chargerQuota: () => undefined,
  };
  const c = ctxHttp(repond);
  const d = setupEditorDisk(
    refs,
    { ...c, showToast: (m: string) => toasts.push(m), openConfirm: () => Promise.resolve(true) } as never,
    rappels,
  );
  return { d, toasts, table, comparaisons, appels: c.appels };
}

afterEach(() => vi.restoreAllMocks());
beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => undefined));

describe("rechargement depuis le disque", () => {
  it("le texte et les en-têtes X-Mtime / X-Sha256 de la même réponse deviennent la base", async () => {
    const w = disque(() => new Response("nouveau", { headers: { "X-Mtime": "123.5", "X-Sha256": SHA } }));
    expect(await w.d._reloadFromDisk("a.py")).toBe(true);
    expect(w.table["a.py"]?.getValue()).toBe("nouveau");
    expect(w.d.fileMtimes.value["a.py"]).toBe(123.5);
    expect(w.d.fileShas["a.py"]).toBe(SHA);
    expect(w.appels[0]?.url).toBe("/api/sandbox/download?path=a.py");
  });

  it("un sha mal formé est ignoré, sans perdre le mtime", async () => {
    const w = disque(() => new Response("x", { headers: { "X-Mtime": "9", "X-Sha256": "zz" } }));
    await w.d._reloadFromDisk("a.py");
    expect(w.d.fileMtimes.value["a.py"]).toBe(9);
    expect(w.d.fileShas["a.py"]).toBeUndefined();
  });

  it("échec serveur ou coupure : « Rechargement impossible » (rien en silencieux), le tampon reste", async () => {
    for (const rep of [() => json({}, 500), () => null, () => json({}, 404)]) {
      const w = disque(rep);
      expect(await w.d._reloadFromDisk("a.py")).toBe(false);
      expect(w.toasts).toEqual(["Rechargement impossible. " + SUITE]);
      expect(w.table["a.py"]?.getValue()).toBe("avant");
      const q = disque(rep);
      expect(await q.d._reloadFromDisk("a.py", { quiet: true })).toBe(false);
      expect(q.toasts).toEqual([]);
    }
  });

  it("un binaire n'est pas chargé dans le tampon", async () => {
    const w = disque(() => new Response(new Blob([new Uint8Array([0, 1, 2, 0, 0, 0])])));
    expect(await w.d._reloadFromDisk("a.py")).toBe(false);
    expect(w.table["a.py"]?.getValue()).toBe("avant");
  });
});

describe("version disque d'une comparaison", () => {
  it("lue telle quelle ; 404 : fichier absent = texte vide ; autre échec : « Version disque illisible »", async () => {
    const ok = disque(() => new Response("sur disque"));
    await ok.d.conflictCompare("a.py");
    expect(ok.comparaisons).toEqual([["a.py", "sur disque"]]);
    const absent = disque(() => json({}, 404));
    await absent.d.conflictCompare("a.py");
    expect(absent.comparaisons).toEqual([["a.py", ""]]);
    for (const rep of [() => json({}, 500), () => null]) {
      const w = disque(rep);
      await w.d.conflictCompare("a.py");
      expect(w.comparaisons).toEqual([]);
      expect(w.toasts).toEqual(["Version disque illisible"]);
    }
  });
});

function visionneuses(repond: Repond) {
  const toasts: string[] = [];
  const refs = {
    openTabs: ref([{ path: "b.bin" }]),
    activeTabPath: ref<string | null>("b.bin"),
    settings: ref({ enable_editor: true }),
    showEditor: ref(true),
    features: ref({ office_preview: true }),
    monacoRef: { instance: null },
  };
  const c = ctxHttp(repond);
  const v = setupEditorViewers(refs, { ...c, showToast: (m: string) => toasts.push(m) } as never, {
    url: (e) => "/api/sandbox/" + e,
    fermerOnglet: () => undefined,
    ouvrirFichier: () => Promise.resolve(),
    poserMtime: () => undefined,
    canonique: (p) => p,
  });
  return { v, toasts, appels: c.appels };
}

describe("visionneuse hexadécimale", () => {
  it("demande les 4 premiers Ko ; la taille totale vient de Content-Range", async () => {
    const w = visionneuses(
      () =>
        new Response(new Uint8Array(4096).fill(65), {
          status: 206,
          headers: { "Content-Range": "bytes 0-4095/123456" },
        }),
    );
    await w.v._openHex("b.bin");
    expect(new Headers(w.appels[0]?.init?.headers).get("Range")).toBe("bytes=0-4095");
    expect(w.v.hexViewerData.value?.size).toBe(123456);
    expect(w.v.hexViewerData.value?.bytes.length).toBe(4096);
    expect(w.v.hexViewerLoading.value).toBe(false);
  });

  it("serveur sans Range (200) : la taille vient de Content-Length, sinon des octets reçus ; flux coupé à 4096", async () => {
    const a = visionneuses(
      () => new Response(new Uint8Array(100), { status: 200, headers: { "Content-Length": "100" } }),
    );
    await a.v._openHex("b.bin");
    expect(a.v.hexViewerData.value?.size).toBe(100);
    const b = visionneuses(() => new Response(new Uint8Array(10_000).fill(1)));
    await b.v._openHex("b.bin");
    expect(b.v.hexViewerData.value?.bytes.length).toBe(4096);
  });

  it("échec : message d'erreur, le chargement est levé", async () => {
    const a = visionneuses(() => json({}, 500));
    await a.v._openHex("b.bin");
    expect(a.toasts).toEqual(["Lecture binaire échouée. " + SUITE]);
    expect(a.v.hexViewerLoading.value).toBe(false);
    expect(a.v.hexViewerData.value).toBeNull();
    const b = visionneuses(() => null);
    await b.v._openHex("b.bin");
    expect(b.toasts.at(-1)).toBe("Lecture binaire échouée. " + SUITE);
  });
});
