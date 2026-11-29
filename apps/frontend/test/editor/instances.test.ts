// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/instances.test.ts — éditeurs Monaco : options issues des réglages, diff et panneau droit créés au premier besoin, 50 cycles création / libération sans abonnement, observateur ni éditeur restant, préférences appliquées au panneau droit. */
import { afterEach, describe, expect, it, vi } from "vitest";

import { creerEditeurs, preferencesEditeur, themeEditeur } from "../../src/features/editor/instances";
import type { EditeurMonaco, MonacoEditeurs, RappelsEditeurs } from "../../src/features/editor/instances";

class Compteurs {
  abonnements = 0;
  editeurs = 0;
  modeles = 0;
  observateurs = 0;
  globaux = 0;
  commandes: Array<[number, () => void]> = [];
}

function fauxMonaco(c: Compteurs) {
  const options: Array<Record<string, unknown>> = [];
  const abonner = () => {
    c.abonnements++;
    let fait = false;
    return {
      dispose: () => {
        if (!fait) c.abonnements--;
        fait = true;
      },
    };
  };
  const editeur = (o: Record<string, unknown>): EditeurMonaco & { opts: Record<string, unknown> } => {
    c.editeurs++;
    let libere = false;
    const ed = {
      opts: { ...o },
      onDidChangeCursorPosition: abonner,
      onDidChangeModelContent: abonner,
      onDidChangeCursorSelection: abonner,
      onDidChangeModel: abonner,
      onDidChangeModelOptions: abonner,
      onDidBlurEditorText: abonner,
      onDidFocusEditorText: abonner,
      onContextMenu: abonner,
      addCommand: (touches: number, fn: () => void) => c.commandes.push([touches, fn]),
      updateOptions: (n: object) => Object.assign(ed.opts, n),
      layout: () => undefined,
      dispose: () => {
        if (!libere) c.editeurs--;
        libere = true;
      },
    };
    options.push(ed.opts);
    return ed;
  };
  const monaco: MonacoEditeurs = {
    editor: {
      create: (_el, o) => editeur(o as Record<string, unknown>),
      createDiffEditor: () => {
        c.editeurs++;
        return {
          getModifiedEditor: () => ({
            addCommand: (touches: number, fn: () => void) => c.commandes.push([touches, fn]),
          }),
          updateOptions: () => undefined,
          layout: () => undefined,
          dispose: () => {
            c.editeurs--;
          },
        };
      },
      createModel: () => {
        c.modeles++;
        let libere = false;
        return {
          isDisposed: () => libere,
          dispose: () => {
            libere = true;
            c.modeles--;
          },
        };
      },
      onDidChangeMarkers: () => {
        c.globaux++;
        return { dispose: () => undefined };
      },
      setTheme: () => undefined,
    },
    languages: {
      registerDocumentFormattingEditProvider: () => {
        c.globaux++;
        return { dispose: () => undefined };
      },
    },
    KeyMod: { CtrlCmd: 2048, Alt: 512 },
    KeyCode: { KeyS: 49, Backslash: 93 },
  };
  return { monaco, options };
}

const rien = (): undefined => undefined;
const rappels: RappelsEditeurs = {
  curseur: rien,
  contenuPrincipal: rien,
  selection: rien,
  modeleChange: rien,
  optionsModele: rien,
  completer: rien,
  flouPrincipal: rien,
  menu: rien,
  focusGauche: rien,
  focusDroit: rien,
  contenuDroit: rien,
  flouDroit: rien,
  enregistrerAutre: rien,
  redimension: rien,
  problemes: rien,
  formaterPython: rien,
};

function elements() {
  const parent = document.createElement("div");
  const principal = document.createElement("div");
  parent.appendChild(principal);
  return { principal, diff: document.createElement("div"), droit: document.createElement("div") };
}

afterEach(() => vi.unstubAllGlobals());

describe("éditeurs Monaco", () => {
  it("préchauffage : un éditeur et un diff créés puis libérés hors écran, sans thème global ; rien une fois les éditeurs créés", async () => {
    vi.resetModules();
    const m = await import("../../src/features/editor/instances");
    const c = new Compteurs();
    const { monaco, options } = fauxMonaco(c);
    const diffs: object[] = [];
    const diff = monaco.editor.createDiffEditor;
    monaco.editor.createDiffEditor = (el, o) => (diffs.push(o), diff(el, o));
    const enfants = document.body.childElementCount;
    m.prechaufferEditeurs(monaco, { editor_font_size: 18 });
    expect(options).toHaveLength(1);
    expect(options[0]).toMatchObject({ fontSize: 18 });
    expect(options[0]).not.toHaveProperty("theme");
    expect(diffs).toEqual([{ automaticLayout: false }]);
    expect(c.editeurs).toBe(0);
    expect(document.body.childElementCount).toBe(enfants);
    m.prechaufferEditeurs(monaco, {});
    expect(options).toHaveLength(1);

    vi.resetModules();
    const n = await import("../../src/features/editor/instances");
    n.creerEditeurs(monaco, elements(), {}, rappels).liberer();
    const avant = options.length;
    n.prechaufferEditeurs(monaco, {});
    expect(options).toHaveLength(avant);
  });

  it("préchauffage en tranches : l'éditeur puis le diff, chacun dans la sienne", async () => {
    vi.resetModules();
    const m = await import("../../src/features/editor/instances");
    const c = new Compteurs();
    const { monaco, options } = fauxMonaco(c);
    let diffs = 0;
    const diff = monaco.editor.createDiffEditor;
    monaco.editor.createDiffEditor = (el, o) => (diffs++, diff(el, o));
    const tranches: (() => void)[] = [];
    m.prechaufferEditeurs(monaco, {}, (f) => tranches.push(f));
    expect([tranches.length, options.length, diffs]).toEqual([2, 0, 0]);
    tranches[0]?.();
    expect([options.length, diffs]).toEqual([1, 0]);
    tranches[1]?.();
    expect([options.length, diffs]).toEqual([1, 1]);

    // Vrais éditeurs créés entre le survol et une tranche : la tranche ne crée plus rien.
    vi.resetModules();
    const n = await import("../../src/features/editor/instances");
    const plus: (() => void)[] = [];
    n.prechaufferEditeurs(monaco, {}, (f) => plus.push(f));
    n.creerEditeurs(monaco, elements(), {}, rappels).liberer();
    const avant = [options.length, diffs];
    for (const f of plus) f();
    expect([options.length, diffs]).toEqual(avant);
  });

  it("préférences bornées et thème", () => {
    expect(
      preferencesEditeur({ editor_font_size: 99, editor_tab_size: 0, editor_word_wrap: "x" }),
    ).toMatchObject({
      fontSize: 32,
      tabSize: 4,
      wordWrap: "off",
      lineNumbers: "on",
      minimap: { enabled: false },
    });
    expect(themeEditeur({ editor_dark_mode: false })).toBe("vs");
    expect(themeEditeur(null)).toBe("vs-dark");
  });

  it("50 cycles création / libération : aucun abonnement, observateur, éditeur ni modèle restant ; globaux posés une fois", () => {
    const c = new Compteurs();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe(): void {
          c.observateurs++;
        }
        disconnect(): void {
          c.observateurs--;
        }
        unobserve(): void {}
      },
    );
    const { monaco } = fauxMonaco(c);
    for (let i = 0; i < 50; i++) {
      const e = creerEditeurs(monaco, elements(), {}, rappels);
      expect(c.editeurs).toBe(1);
      expect(e.droit()).toBe(e.droit());
      expect(e.differences()?.diff).toBe(e.differences()?.diff);
      expect(c.editeurs).toBe(3);
      expect(c.observateurs).toBe(1);
      expect(e.ressources).toBeGreaterThan(10);
      e.liberer();
      e.liberer();
      expect(e.ressources).toBe(0);
      expect(e.droit()).toBeNull();
      expect(e.differences()).toBeNull();
      expect(c).toMatchObject({ abonnements: 0, editeurs: 0, modeles: 0, observateurs: 0 });
    }
    expect(c.globaux).toBeLessThanOrEqual(2);
  });

  it("diff et panneau droit créés à leur premier besoin, sans option de thème ; rien sans conteneur", () => {
    const c = new Compteurs();
    const { monaco, options } = fauxMonaco(c);
    const diffs: object[] = [];
    const diff = monaco.editor.createDiffEditor;
    monaco.editor.createDiffEditor = (el, o) => (diffs.push(o), diff(el, o));
    const e = creerEditeurs(monaco, elements(), { editor_dark_mode: false }, rappels);
    expect(options).toHaveLength(1);
    expect(options[0]).toMatchObject({ theme: "vs" });
    expect(c).toMatchObject({ editeurs: 1, modeles: 0 });
    const droit = e.droit();
    expect(options).toHaveLength(2);
    expect(options[1]).not.toHaveProperty("theme");
    expect(e.differences()).not.toBeNull();
    expect(diffs).toHaveLength(1);
    expect(diffs[0]).not.toHaveProperty("theme");
    expect(c).toMatchObject({ editeurs: 3, modeles: 1 });
    expect(e.droit()).toBe(droit);
    e.liberer();
    const sans = creerEditeurs(monaco, { ...elements(), diff: null, droit: null }, {}, rappels);
    expect([sans.droit(), sans.differences()]).toEqual([null, null]);
    sans.liberer();
    expect(c).toMatchObject({ editeurs: 0, modeles: 0 });
  });

  it("Ctrl+S : une seule commande Monaco, quels que soient les éditeurs créés (une commande vaut pour tous)", () => {
    const c = new Compteurs();
    const { monaco } = fauxMonaco(c);
    const autre = vi.fn();
    const e = creerEditeurs(monaco, elements(), {}, { ...rappels, enregistrerAutre: autre });
    e.droit();
    e.differences();
    const ctrlS = c.commandes.filter(([touches]) => touches === (2048 | 49));
    expect(ctrlS).toHaveLength(1);
    ctrlS[0]![1]();
    expect(autre).toHaveBeenCalledTimes(1);
    e.liberer();
  });

  it("préférences à chaud : appliquées aussi au panneau droit, et reprises par un éditeur créé ensuite", () => {
    const c = new Compteurs();
    const { monaco, options } = fauxMonaco(c);
    const e = creerEditeurs(monaco, elements(), { editor_font_size: 14 }, rappels);
    e.droit();
    e.appliquerPreferences({ editor_font_size: 20, editor_minimap: true });
    expect(options).toHaveLength(2);
    for (const o of options) expect(o).toMatchObject({ fontSize: 20, minimap: { enabled: true } });
    e.liberer();
    const f = creerEditeurs(monaco, elements(), { editor_font_size: 14 }, rappels);
    f.appliquerPreferences({ editor_font_size: 22 });
    f.droit();
    expect(options.at(-1)).toMatchObject({ fontSize: 22 });
    f.liberer();
  });

  it("mouvement : défilement et curseur animés, coupés quand le compte ou le poste réduit ; le choix est lu dans les réglages reçus et repris à chaud", () => {
    // Poste qui réduit ; une seule liste de requête, vivante comme celle du navigateur.
    const poste = { matches: true };
    vi.stubGlobal("matchMedia", () => poste);
    const anime = { smoothScrolling: true, cursorBlinking: "smooth", cursorSmoothCaretAnimation: "on" };
    const reduit = { smoothScrolling: false, cursorBlinking: "blink", cursorSmoothCaretAnimation: "off" };
    const { monaco, options } = fauxMonaco(new Compteurs());
    // Compte en « Complètes » : animé malgré le poste, sans que l'état de la page ait été posé.
    const f = creerEditeurs(monaco, elements(), { ui_motion: "full" }, rappels);
    f.droit();
    expect(options[0]).toMatchObject(anime);
    expect(options[1]).toMatchObject({ smoothScrolling: true });
    expect(options[1]).not.toHaveProperty("cursorSmoothCaretAnimation");
    f.appliquerPreferences({ ui_motion: "reduced" });
    expect(options[0]).toMatchObject(reduit);
    expect(options[1]).toMatchObject({ smoothScrolling: false });
    f.appliquerPreferences({ ui_motion: "system" });
    expect(options[0]).toMatchObject(reduit);
    poste.matches = false;
    f.appliquerPreferences({});
    expect(options[0]).toMatchObject(anime);
    f.liberer();
    const g = creerEditeurs(monaco, elements(), { ui_motion: "reduced" }, rappels);
    expect(options.at(-1)).toMatchObject(reduit);
    g.liberer();
  });

  it("mouvement : l'éditeur de différences garde le défilement d'origine de Monaco, à sa création comme à chaud", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    const { monaco } = fauxMonaco(new Compteurs());
    const recus: object[] = [];
    const creer = monaco.editor.createDiffEditor;
    monaco.editor.createDiffEditor = (el, o) => {
      const d = creer(el, o);
      d.updateOptions = (n: object) => void recus.push(n);
      return d;
    };
    const f = creerEditeurs(monaco, elements(), {}, rappels);
    f.appliquerPreferences({});
    f.differences();
    f.appliquerPreferences({ ui_motion: "full" });
    expect(recus.length).toBeGreaterThan(0);
    for (const o of recus) expect(o).not.toHaveProperty("smoothScrolling");
    f.liberer();
  });
});
