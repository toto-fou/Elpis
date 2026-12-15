// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/instances.test.ts — éditeurs Monaco : options issues des réglages, diff et panneau droit créés au premier besoin, 50 cycles création / libération sans abonnement, observateur ni éditeur restant, préférences appliquées au panneau droit. */
import { afterEach, describe, expect, it, vi } from "vitest";

import { createEditors, editorPreferences, editorTheme } from "../../src/features/editor/instances";
import type { MonacoEditor, MonacoEditors, EditorsCallbacks } from "../../src/features/editor/instances";

class Counters {
  subscriptions = 0;
  editors = 0;
  models = 0;
  observers = 0;
  globals = 0;
  commandes: Array<[number, () => void]> = [];
}

function fakeMonaco(c: Counters) {
  const options: Array<Record<string, unknown>> = [];
  const subscribe = () => {
    c.subscriptions++;
    let done = false;
    return {
      dispose: () => {
        if (!done) c.subscriptions--;
        done = true;
      },
    };
  };
  const editor = (o: Record<string, unknown>): MonacoEditor & { opts: Record<string, unknown> } => {
    c.editors++;
    let released = false;
    const ed = {
      opts: { ...o },
      onDidChangeCursorPosition: subscribe,
      onDidChangeModelContent: subscribe,
      onDidChangeCursorSelection: subscribe,
      onDidChangeModel: subscribe,
      onDidChangeModelOptions: subscribe,
      onDidBlurEditorText: subscribe,
      onDidFocusEditorText: subscribe,
      onContextMenu: subscribe,
      addCommand: (touches: number, fn: () => void) => c.commandes.push([touches, fn]),
      updateOptions: (n: object) => Object.assign(ed.opts, n),
      layout: () => undefined,
      dispose: () => {
        if (!released) c.editors--;
        released = true;
      },
    };
    options.push(ed.opts);
    return ed;
  };
  const monaco: MonacoEditors = {
    editor: {
      create: (_el, o) => editor(o as Record<string, unknown>),
      createDiffEditor: () => {
        c.editors++;
        return {
          getModifiedEditor: () => ({
            addCommand: (touches: number, fn: () => void) => c.commandes.push([touches, fn]),
          }),
          updateOptions: () => undefined,
          layout: () => undefined,
          dispose: () => {
            c.editors--;
          },
        };
      },
      createModel: () => {
        c.models++;
        let released = false;
        return {
          isDisposed: () => released,
          dispose: () => {
            released = true;
            c.models--;
          },
        };
      },
      onDidChangeMarkers: () => {
        c.globals++;
        return { dispose: () => undefined };
      },
      setTheme: () => undefined,
    },
    languages: {
      registerDocumentFormattingEditProvider: () => {
        c.globals++;
        return { dispose: () => undefined };
      },
    },
    KeyMod: { CtrlCmd: 2048, Alt: 512 },
    KeyCode: { KeyS: 49, Backslash: 93 },
  };
  return { monaco, options };
}

const nothing = (): undefined => undefined;
const callbacks: EditorsCallbacks = {
  cursor: nothing,
  mainContent: nothing,
  selection: nothing,
  modelChange: nothing,
  modelOptions: nothing,
  complete: nothing,
  mainBlur: nothing,
  menu: nothing,
  leftFocus: nothing,
  rightFocus: nothing,
  rightContent: nothing,
  rightBlur: nothing,
  saveOther: nothing,
  resize: nothing,
  problems: nothing,
  formatPython: nothing,
};

function elements() {
  const parent = document.createElement("div");
  const main = document.createElement("div");
  parent.appendChild(main);
  return { main, diff: document.createElement("div"), right: document.createElement("div") };
}

afterEach(() => vi.unstubAllGlobals());

describe("éditeurs Monaco", () => {
  it("préchauffage : un éditeur et un diff créés puis libérés hors écran, sans thème global ; rien une fois les éditeurs créés", async () => {
    vi.resetModules();
    const m = await import("../../src/features/editor/instances");
    const c = new Counters();
    const { monaco, options } = fakeMonaco(c);
    const diffs: object[] = [];
    const diff = monaco.editor.createDiffEditor;
    monaco.editor.createDiffEditor = (el, o) => (diffs.push(o), diff(el, o));
    const children = document.body.childElementCount;
    m.prewarmEditors(monaco, { editor_font_size: 18 });
    expect(options).toHaveLength(1);
    expect(options[0]).toMatchObject({ fontSize: 18 });
    expect(options[0]).not.toHaveProperty("theme");
    expect(diffs).toEqual([{ automaticLayout: false }]);
    expect(c.editors).toBe(0);
    expect(document.body.childElementCount).toBe(children);
    m.prewarmEditors(monaco, {});
    expect(options).toHaveLength(1);

    vi.resetModules();
    const n = await import("../../src/features/editor/instances");
    n.createEditors(monaco, elements(), {}, callbacks).dispose();
    const before = options.length;
    n.prewarmEditors(monaco, {});
    expect(options).toHaveLength(before);
  });

  it("préchauffage en tranches : l'éditeur puis le diff, chacun dans la sienne", async () => {
    vi.resetModules();
    const m = await import("../../src/features/editor/instances");
    const c = new Counters();
    const { monaco, options } = fakeMonaco(c);
    let diffs = 0;
    const diff = monaco.editor.createDiffEditor;
    monaco.editor.createDiffEditor = (el, o) => (diffs++, diff(el, o));
    const slices: (() => void)[] = [];
    m.prewarmEditors(monaco, {}, (f) => slices.push(f));
    expect([slices.length, options.length, diffs]).toEqual([2, 0, 0]);
    slices[0]?.();
    expect([options.length, diffs]).toEqual([1, 0]);
    slices[1]?.();
    expect([options.length, diffs]).toEqual([1, 1]);

    // Vrais éditeurs créés entre le survol et une tranche : la tranche ne crée plus rien.
    vi.resetModules();
    const n = await import("../../src/features/editor/instances");
    const plus: (() => void)[] = [];
    n.prewarmEditors(monaco, {}, (f) => plus.push(f));
    n.createEditors(monaco, elements(), {}, callbacks).dispose();
    const before = [options.length, diffs];
    for (const f of plus) f();
    expect([options.length, diffs]).toEqual(before);
  });

  it("préférences bornées et thème", () => {
    expect(
      editorPreferences({ editor_font_size: 99, editor_tab_size: 0, editor_word_wrap: "x" }),
    ).toMatchObject({
      fontSize: 32,
      tabSize: 4,
      wordWrap: "off",
      lineNumbers: "on",
      minimap: { enabled: false },
    });
    expect(editorTheme({ editor_dark_mode: false })).toBe("vs");
    expect(editorTheme(null)).toBe("vs-dark");
  });

  it("50 cycles création / libération : aucun abonnement, observateur, éditeur ni modèle restant ; globaux posés une fois", () => {
    const c = new Counters();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe(): void {
          c.observers++;
        }
        disconnect(): void {
          c.observers--;
        }
        unobserve(): void {}
      },
    );
    const { monaco } = fakeMonaco(c);
    for (let i = 0; i < 50; i++) {
      const e = createEditors(monaco, elements(), {}, callbacks);
      expect(c.editors).toBe(1);
      expect(e.right()).toBe(e.right());
      expect(e.diffs()?.diff).toBe(e.diffs()?.diff);
      expect(c.editors).toBe(3);
      expect(c.observers).toBe(1);
      expect(e.resources).toBeGreaterThan(10);
      e.dispose();
      e.dispose();
      expect(e.resources).toBe(0);
      expect(e.right()).toBeNull();
      expect(e.diffs()).toBeNull();
      expect(c).toMatchObject({ subscriptions: 0, editors: 0, models: 0, observers: 0 });
    }
    expect(c.globals).toBeLessThanOrEqual(2);
  });

  it("diff et panneau droit créés à leur premier besoin, sans option de thème ; rien sans conteneur", () => {
    const c = new Counters();
    const { monaco, options } = fakeMonaco(c);
    const diffs: object[] = [];
    const diff = monaco.editor.createDiffEditor;
    monaco.editor.createDiffEditor = (el, o) => (diffs.push(o), diff(el, o));
    const e = createEditors(monaco, elements(), { editor_dark_mode: false }, callbacks);
    expect(options).toHaveLength(1);
    expect(options[0]).toMatchObject({ theme: "vs" });
    expect(c).toMatchObject({ editors: 1, models: 0 });
    const right = e.right();
    expect(options).toHaveLength(2);
    expect(options[1]).not.toHaveProperty("theme");
    expect(e.diffs()).not.toBeNull();
    expect(diffs).toHaveLength(1);
    expect(diffs[0]).not.toHaveProperty("theme");
    expect(c).toMatchObject({ editors: 3, models: 1 });
    expect(e.right()).toBe(right);
    e.dispose();
    const without = createEditors(monaco, { ...elements(), diff: null, right: null }, {}, callbacks);
    expect([without.right(), without.diffs()]).toEqual([null, null]);
    without.dispose();
    expect(c).toMatchObject({ editors: 0, models: 0 });
  });

  it("Ctrl+S : une seule commande Monaco, quels que soient les éditeurs créés (une commande vaut pour tous)", () => {
    const c = new Counters();
    const { monaco } = fakeMonaco(c);
    const other = vi.fn();
    const e = createEditors(monaco, elements(), {}, { ...callbacks, saveOther: other });
    e.right();
    e.diffs();
    const ctrlS = c.commandes.filter(([touches]) => touches === (2048 | 49));
    expect(ctrlS).toHaveLength(1);
    ctrlS[0]![1]();
    expect(other).toHaveBeenCalledTimes(1);
    e.dispose();
  });

  it("préférences à chaud : appliquées aussi au panneau droit, et reprises par un éditeur créé ensuite", () => {
    const c = new Counters();
    const { monaco, options } = fakeMonaco(c);
    const e = createEditors(monaco, elements(), { editor_font_size: 14 }, callbacks);
    e.right();
    e.applyPreferences({ editor_font_size: 20, editor_minimap: true });
    expect(options).toHaveLength(2);
    for (const o of options) expect(o).toMatchObject({ fontSize: 20, minimap: { enabled: true } });
    e.dispose();
    const f = createEditors(monaco, elements(), { editor_font_size: 14 }, callbacks);
    f.applyPreferences({ editor_font_size: 22 });
    f.right();
    expect(options.at(-1)).toMatchObject({ fontSize: 22 });
    f.dispose();
  });

  it("mouvement : défilement et curseur animés, coupés quand le compte ou le poste réduit ; le choix est lu dans les réglages reçus et repris à chaud", () => {
    // Poste qui réduit ; une seule liste de requête, vivante comme celle du navigateur.
    const desktop = { matches: true };
    vi.stubGlobal("matchMedia", () => desktop);
    const animated = { smoothScrolling: true, cursorBlinking: "smooth", cursorSmoothCaretAnimation: "on" };
    const reduced = { smoothScrolling: false, cursorBlinking: "blink", cursorSmoothCaretAnimation: "off" };
    const { monaco, options } = fakeMonaco(new Counters());
    // Compte en « Complètes » : animé malgré le poste, sans que l'état de la page ait été posé.
    const f = createEditors(monaco, elements(), { ui_motion: "full" }, callbacks);
    f.right();
    expect(options[0]).toMatchObject(animated);
    expect(options[1]).toMatchObject({ smoothScrolling: true });
    expect(options[1]).not.toHaveProperty("cursorSmoothCaretAnimation");
    f.applyPreferences({ ui_motion: "reduced" });
    expect(options[0]).toMatchObject(reduced);
    expect(options[1]).toMatchObject({ smoothScrolling: false });
    f.applyPreferences({ ui_motion: "system" });
    expect(options[0]).toMatchObject(reduced);
    desktop.matches = false;
    f.applyPreferences({});
    expect(options[0]).toMatchObject(animated);
    f.dispose();
    const g = createEditors(monaco, elements(), { ui_motion: "reduced" }, callbacks);
    expect(options.at(-1)).toMatchObject(reduced);
    g.dispose();
  });

  it("mouvement : l'éditeur de différences garde le défilement d'origine de Monaco, à sa création comme à chaud", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    const { monaco } = fakeMonaco(new Counters());
    const received: object[] = [];
    const create = monaco.editor.createDiffEditor;
    monaco.editor.createDiffEditor = (el, o) => {
      const d = create(el, o);
      d.updateOptions = (n: object) => void received.push(n);
      return d;
    };
    const f = createEditors(monaco, elements(), {}, callbacks);
    f.applyPreferences({});
    f.diffs();
    f.applyPreferences({ ui_motion: "full" });
    expect(received.length).toBeGreaterThan(0);
    for (const o of received) expect(o).not.toHaveProperty("smoothScrolling");
    f.dispose();
  });
});
