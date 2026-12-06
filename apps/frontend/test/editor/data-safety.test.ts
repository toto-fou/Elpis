// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/data-safety.test.ts — unsaved work: a failed or partial recovery copy is announced, an unrestored buffer stays stored, a failed scheduled save is shown once, and a logged-out session shows no failure. */
import { ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { appliquerEdition } from "../../src/features/editor/ecriture-modele";
import { setupEditorSandboxFs } from "../../src/features/editor/fichiers";
import type { Onglet, ResultatRecherche } from "../../src/features/editor/fichiers";
import { ServiceSauvegarde } from "../../src/features/editor/sauvegarde";
import { setupEditorRescue } from "../../src/features/editor/secours";
import type { NoeudArbre } from "../../src/features/editor/schemas-bac";
import { FauxModele } from "./faux-modele";
import { COMPTE_A, clientSurFetch, sessionDeTest } from "../aides";

const CLE = "elpis.editor.rescue.alice";

/** In-memory storage; a value longer than `limite` is refused like a full quota. */
function fauxStockage(limite = Infinity) {
  const donnees = new Map<string, string>();
  const stockage = {
    getItem: (k: string): string | null => donnees.get(k) ?? null,
    setItem: (k: string, v: string): void => {
      if (v.length > limite) throw new DOMException("full", "QuotaExceededError");
      donnees.set(k, v);
    },
    removeItem: (k: string): void => {
      donnees.delete(k);
    },
  };
  return { stockage, donnees };
}

let stock = fauxStockage();
beforeEach(() => {
  stock = fauxStockage();
  vi.stubGlobal("localStorage", stock.stockage);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function monde(options: { ouvrirEchoue?: string[] } = {}) {
  const table: Record<string, FauxModele> = {};
  const original: Record<string, string> = {};
  const toasts: Array<[string, string | undefined]> = [];
  const refs = {
    user: ref<{ username?: string } | null>({ username: "alice" }),
    openTabs: ref<Array<{ path: string }>>([]),
    activeTabPath: ref<string | null>(null),
    isEditorDirty: ref(false),
    modeles: { ok: (p: string) => !!table[p] && !table[p].libere, table },
    fileShas: {} as Record<string, string>,
    fileMtimes: ref<Record<string, number>>({}),
    fileFormats: {} as Record<string, { bom: boolean }>,
  };
  const ouvrir = (p: string, texte: string): FauxModele => {
    const m = new FauxModele(texte);
    table[p] = m;
    original[p] = "";
    refs.openTabs.value.push({ path: p });
    return m;
  };
  const s = setupEditorRescue(refs, {
    estModifie: (p) => !!table[p] && table[p].getValue() !== original[p],
    lectureSeule: () => false,
    ouvrirFichier: (p) => {
      if (options.ouvrirEchoue?.includes(p)) return Promise.reject(new Error("gone"));
      if (!table[p]) table[p] = new FauxModele("disque");
      return Promise.resolve();
    },
    editionMinimale: (m, a, b) => appliquerEdition(m as FauxModele, a, b),
    poserBase: () => undefined,
    confirmer: () => Promise.resolve(true),
    rafraichirModifies: () => undefined,
    toast: (m, t) => toasts.push([m, t]),
  });
  return { s, ouvrir, toasts, table };
}

describe("recovery copy at session end", () => {
  it("a storage refusal is reported with the failed paths and an error toast", () => {
    const w = monde();
    w.ouvrir("a.py", "x");
    stock = fauxStockage(0);
    vi.stubGlobal("localStorage", stock.stockage);
    const r = w.s.rescueDirtyBuffers();
    expect(r).toEqual({ saved: 0, failed: ["a.py"] });
    expect(w.toasts).toEqual([
      [expect.stringMatching(/^Modifications non enregistrées : copie de secours impossible\./), "error"],
    ]);
  });

  it("a buffer over the size cap is reported and the others are kept", () => {
    const w = monde();
    w.ouvrir("small.py", "petit");
    w.ouvrir("big.py", "x".repeat(3 * 1024 * 1024 + 1));
    const r = w.s.rescueDirtyBuffers();
    expect(r).toEqual({ saved: 1, failed: ["big.py"] });
    const garde = JSON.parse(stock.donnees.get(CLE) ?? "[]") as Array<{ path: string }>;
    expect(garde.map((t) => t.path)).toEqual(["small.py"]);
    expect(w.toasts).toHaveLength(1);
  });

  it("when the whole set is refused, what fits is still stored", () => {
    const w = monde();
    w.ouvrir("a.py", "aaaa");
    w.ouvrir("b.py", "b".repeat(80));
    stock = fauxStockage(200);
    vi.stubGlobal("localStorage", stock.stockage);
    const r = w.s.rescueDirtyBuffers();
    expect(r.saved).toBe(1);
    expect(r.failed).toEqual(["b.py"]);
  });

  it("everything stored: no failure toast", () => {
    const w = monde();
    w.ouvrir("a.py", "x");
    expect(w.s.rescueDirtyBuffers()).toEqual({ saved: 1, failed: [] });
    expect(w.toasts).toEqual([]);
  });
});

describe("restoration of recovered buffers", () => {
  it("a buffer that cannot be reopened stays stored and is announced", async () => {
    const avant = monde();
    avant.ouvrir("a.py", "va");
    avant.ouvrir("b.py", "vb");
    avant.s.rescueDirtyBuffers();
    const apres = monde({ ouvrirEchoue: ["b.py"] });
    await apres.s._maybeRestoreRescued();
    expect(apres.table["a.py"]?.getValue()).toBe("va");
    const restes = JSON.parse(stock.donnees.get(CLE) ?? "[]") as Array<{ path: string }>;
    expect(restes.map((t) => t.path)).toEqual(["b.py"]);
    expect(apres.toasts.some(([m, t]) => /^1 fichier\(s\) non restauré\(s\)/.test(m) && t === "error")).toBe(
      true,
    );
  });

  it("a buffer the model refuses stays stored", async () => {
    const avant = monde();
    avant.ouvrir("a.py", "va");
    avant.s.rescueDirtyBuffers();
    const apres = monde();
    const m = new FauxModele("disque");
    m.pushEditOperations = () => {
      throw new Error("refused");
    };
    apres.table["a.py"] = m;
    await apres.s._maybeRestoreRescued();
    expect(stock.donnees.has(CLE)).toBe(true);
    expect(apres.toasts.some(([mess]) => /non restauré/.test(mess))).toBe(true);
  });

  it("a full restoration removes the key", async () => {
    const avant = monde();
    avant.ouvrir("a.py", "va");
    avant.s.rescueDirtyBuffers();
    await monde().s._maybeRestoreRescued();
    expect(stock.donnees.has(CLE)).toBe(false);
  });
});

describe("scheduled save", () => {
  it("a failing deadline is reported once per streak", async () => {
    const surEchec = vi.fn();
    let echoue = true;
    const s = new ServiceSauvegarde({
      lire: () => null,
      ecrire: () => Promise.resolve(true),
      enregistre: () => undefined,
      echeance: () => (echoue ? Promise.reject(new Error("x")) : Promise.resolve()),
      planifier: (r) => {
        r();
        return 1;
      },
      annuler: () => undefined,
      surEchec,
    });
    s.planifier("p", "a.py", 10);
    s.planifier("p", "a.py", 10);
    await new Promise((r) => setTimeout(r, 0));
    expect(surEchec).toHaveBeenCalledTimes(1);
    echoue = false;
    s.planifier("p", "a.py", 10);
    await new Promise((r) => setTimeout(r, 0));
    echoue = true;
    s.planifier("p", "a.py", 10);
    await new Promise((r) => setTimeout(r, 0));
    expect(surEchec).toHaveBeenCalledTimes(2);
  });
});

describe("failures after a logout", () => {
  it("a null tree response on a dead session shows no toast", async () => {
    const toasts: string[] = [];
    const session = sessionDeTest(false);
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
    session.ouvrir(COMPTE_A);
    await api.loadSandboxFiles();
    expect(toasts).toHaveLength(1);
  });
});
