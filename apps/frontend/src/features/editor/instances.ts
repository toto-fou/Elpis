// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/instances.ts — the editor's Monaco editors (main, then diff and right pane at their first need): options from the settings, subscriptions and observer owned then released together, preferences and theme applied live. */
import { log } from "../../platform/log";
import type { UserSettings } from "@elpis/contracts";
import { markRaw } from "vue";

import { readMotionChoice, reducedMotionFor } from "../../platform/motion";

interface Disposable {
  dispose(): void;
}

type EditorContractFields = Pick<
  UserSettings,
  | "enable_editor"
  | "enable_preview"
  | "editor_ratio"
  | "editor_auto_save"
  | "editor_edit_highlight"
  | "editor_follow_active"
  | "editor_persist_tabs"
  | "auto_open_editor_on_write"
  | "editor_dark_mode"
  | "editor_insert_spaces"
  | "editor_line_numbers"
>;

/** Editor settings: fields typed by the settings contract, and loosely read ones that `editorPreferences` sanitises. */
export type EditorSettings = Partial<EditorContractFields> & {
  sandbox_path_display?: string;
  /** UI animations chosen by the account (`system`, `full`, `reduced`). */
  ui_motion?: unknown;
  editor_font_size?: unknown;
  editor_font_family?: unknown;
  editor_tab_size?: unknown;
  editor_word_wrap?: unknown;
  editor_minimap?: unknown;
  [key: string]: unknown;
};

interface EditorPreferences {
  fontSize: number;
  fontFamily: string;
  tabSize: number;
  insertSpaces: boolean;
  wordWrap: "off" | "on" | "bounded";
  minimap: { enabled: boolean };
  lineNumbers: "off" | "on";
}

const FALLBACK_FONTS = ', "Fira Code", "Cascadia Code", Consolas, monospace';

/** Preferences bounded (size 8 to 32, tab 1 to 8), fallback font added. */
export function editorPreferences(s: EditorSettings | null | undefined): EditorPreferences {
  const r = s || {};
  const wrap = r.editor_word_wrap;
  return {
    fontSize: Math.max(8, Math.min(32, Number(r.editor_font_size) || 14)),
    fontFamily: String(r.editor_font_family || "JetBrains Mono") + FALLBACK_FONTS,
    tabSize: Math.max(1, Math.min(8, Number(r.editor_tab_size) || 4)),
    insertSpaces: r.editor_insert_spaces !== false,
    wordWrap: wrap === "on" || wrap === "bounded" ? wrap : "off",
    minimap: { enabled: !!r.editor_minimap },
    lineNumbers: r.editor_line_numbers === false ? "off" : "on",
  };
}

/** Dark theme by default (the editor always was). */
export function editorTheme(s: EditorSettings | null | undefined): "vs" | "vs-dark" {
  return s && s.editor_dark_mode === false ? "vs" : "vs-dark";
}

interface MenuEvent {
  event: { preventDefault(): void; stopPropagation(): void; browserEvent: MouseEvent };
}

export interface MonacoEditor extends Disposable {
  onDidChangeCursorPosition(fn: () => void): Disposable;
  onDidChangeModelContent(fn: () => void): Disposable;
  onDidChangeCursorSelection(fn: () => void): Disposable;
  onDidChangeModel(fn: () => void): Disposable;
  onDidChangeModelOptions(fn: () => void): Disposable;
  onDidBlurEditorText(fn: () => void): Disposable;
  onDidFocusEditorText(fn: () => void): Disposable;
  onContextMenu(fn: (e: MenuEvent) => void): Disposable;
  addCommand(keys: number, fn: () => void): unknown;
  updateOptions(o: object): void;
  layout(): void;
}

interface DiffEditorMonaco extends Disposable {
  updateOptions(o: object): void;
  layout(): void;
}

type DisposableModel = Disposable & { isDisposed(): boolean };

export interface MonacoEditors<
  E extends MonacoEditor = MonacoEditor,
  D extends DiffEditorMonaco = DiffEditorMonaco,
  Model extends DisposableModel = DisposableModel,
> {
  editor: {
    create(el: HTMLElement, o: object): E;
    createDiffEditor(el: HTMLElement, o: object): D;
    createModel(text: string, language: string): Model;
    onDidChangeMarkers(fn: () => void): Disposable;
    setTheme(name: string): void;
  };
  languages: { registerDocumentFormattingEditProvider(language: string, p: object): Disposable };
  KeyMod: { CtrlCmd: number; Alt: number };
  KeyCode: { KeyS: number; Backslash: number };
}

export interface EditorsCallbacks<Model = unknown> {
  cursor(): void;
  mainContent(): void;
  selection(): void;
  modelChange(): void;
  modelOptions(): void;
  complete(): void;
  mainBlur(): void;
  menu(e: MouseEvent): void;
  leftFocus(): void;
  rightFocus(): void;
  rightContent(): void;
  rightBlur(): void;
  /** Ctrl+S received by Monaco, after the window shortcut that saves the active pane. */
  saveOther(): void;
  resize(): void;
  problems(): void;
  formatPython(model: Model): unknown;
}

interface EditorElements {
  main: HTMLElement;
  diff: HTMLElement | null;
  right: HTMLElement | null;
}

export interface Editors<
  E extends MonacoEditor = MonacoEditor,
  D extends DiffEditorMonaco = DiffEditorMonaco,
  Model extends DisposableModel = DisposableModel,
> {
  instance: E;
  /** Right-pane editor, created on first call; `null` without its container or after `dispose`. */
  right(): E | null;
  /** Diff editor and original model, created on first call; `null` without their container or after `dispose`. */
  diffs(): { diff: D; original: Model } | null;
  /** Subscriptions, observer and live editors (0 after `dispose`). */
  readonly resources: number;
  applyPreferences(s: EditorSettings | null | undefined): void;
  relayout(): void;
  dispose(): void;
}

// Once per page (Monaco is global): Python formatter and marker tracking.
let globalsRegistered = false;

/** Smooth scrolling and cursor animation, except with reduced motion: the account's choice read from the settings received (the page state may not have taken it yet), else the device; the animated cursor is the main editor's. */
function motionOptions(s: EditorSettings | null | undefined, main: boolean): Record<string, unknown> {
  const reduced = reducedMotionFor(readMotionChoice(s?.ui_motion));
  return {
    smoothScrolling: !reduced,
    ...(main
      ? { cursorBlinking: reduced ? "blink" : "smooth", cursorSmoothCaretAnimation: reduced ? "off" : "on" }
      : {}),
  };
}

function options(p: EditorPreferences, theme: string): Record<string, unknown> {
  return {
    value: "",
    language: "plaintext",
    theme,
    automaticLayout: false,
    minimap: p.minimap,
    glyphMargin: true,
    fontSize: p.fontSize,
    fontFamily: p.fontFamily,
    lineHeight: 22,
    lineNumbers: p.lineNumbers,
    tabSize: p.tabSize,
    insertSpaces: p.insertSpaces,
    wordWrap: p.wordWrap,
    scrollBeyondLastLine: false,
    padding: { top: 12, bottom: 12 },
    bracketPairColorization: { enabled: true },
    contextmenu: false,
    stickyScroll: { enabled: true, maxLineCount: 5 },
  };
}

// Editors created: nothing left to warm up; warm-up already started: not a second time.
let monacoUsed = false;
let warmupStarted = false;

/** Creates then releases, off screen and without touching the global theme, an editor then a diff editor with the account's settings, each in its slot (skipped if the real editors already exist): fonts measured and Monaco services ready before the first opening. */
export function prewarmEditors(
  monaco: MonacoEditors,
  settings: EditorSettings | null | undefined,
  slot: (f: () => void) => void = (f) => f(),
): void {
  if (monacoUsed || warmupStarted) return;
  warmupStarted = true;
  const o = { ...options(editorPreferences(settings), ""), ...motionOptions(settings, false) };
  delete o.theme;
  const offscreen = (create: (host: HTMLElement) => { dispose(): void }) => (): void => {
    if (monacoUsed) return;
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;left:-10000px;top:0;width:640px;height:420px;visibility:hidden";
    document.body.appendChild(host);
    try {
      create(host).dispose();
    } catch (err) {
      log.debug("[editor] warm-up skipped:", err);
    } finally {
      host.remove();
    }
  };
  slot(offscreen((host) => monaco.editor.create(host, o)));
  slot(offscreen((host) => monaco.editor.createDiffEditor(host, { automaticLayout: false })));
}

/** Creates the main editor, the other two at their first need (no theme option: the page's global theme stays); everything they set up is released by `dispose`. */
export function createEditors<
  E extends MonacoEditor,
  D extends DiffEditorMonaco,
  Model extends DisposableModel,
>(
  monaco: MonacoEditors<E, D, Model>,
  el: EditorElements,
  settings: EditorSettings | null | undefined,
  r: EditorsCallbacks<Model>,
): Editors<E, D, Model> {
  monacoUsed = true;
  let prefs = editorPreferences(settings);
  let current = settings;
  let prefsApplied = false;
  const theme = editorTheme(settings);
  const disposables: Disposable[] = [];
  const keep = (j: Disposable): void => {
    disposables.push(j);
  };
  const instance = markRaw(
    monaco.editor.create(el.main, {
      ...options(prefs, theme),
      ...motionOptions(settings, true),
      renderWhitespace: "selection",
      "semanticHighlighting.enabled": true,
      suggest: { showWords: false },
    }),
  );
  keep(instance.onDidChangeCursorPosition(r.cursor));
  keep(instance.onDidChangeModelContent(r.mainContent));
  keep(instance.onDidChangeCursorSelection(r.selection));
  keep(instance.onDidChangeModel(r.modelChange));
  keep(instance.onDidChangeModelOptions(r.modelOptions));
  instance.addCommand(monaco.KeyMod.Alt | monaco.KeyCode.Backslash, r.complete);
  if (!globalsRegistered) {
    globalsRegistered = true;
    try {
      monaco.languages.registerDocumentFormattingEditProvider("python", {
        provideDocumentFormattingEdits: (m: Model) => r.formatPython(m),
      });
    } catch (err) {
      log.debug("[editor] python formatter not registered:", err);
    }
    try {
      monaco.editor.onDidChangeMarkers(() => r.problems());
    } catch (err) {
      log.debug("[editor] markers listener not registered:", err);
    }
  }
  keep(instance.onDidBlurEditorText(r.mainBlur));
  // A Monaco command applies to all its editors (the last one set wins): Ctrl+S has only one, set here.
  instance.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, r.saveOther);
  keep(
    instance.onContextMenu((e) => {
      e.event.preventDefault();
      e.event.stopPropagation();
      r.menu(e.event.browserEvent);
    }),
  );

  keep(instance.onDidFocusEditorText(r.leftFocus));

  let released = false;
  let diff: D | null = null;
  let originalModel: Model | null = null;
  function diffEditors(): { diff: D; original: Model } | null {
    if (!diff && el.diff && !released) {
      const d = markRaw(
        monaco.editor.createDiffEditor(el.diff, {
          automaticLayout: false,
          originalEditable: false,
          readOnly: false,
          renderSideBySide: true,
        }),
      );
      if (prefsApplied) d.updateOptions(prefs);
      originalModel = markRaw(monaco.editor.createModel("", "plaintext"));
      diff = d;
    }
    return diff && originalModel && !released ? { diff, original: originalModel } : null;
  }

  let instance2: E | null = null;
  function rightEditor(): E | null {
    if (!instance2 && el.right && !released) {
      const o = { ...options(prefs, ""), ...motionOptions(current, false) };
      delete o.theme;
      const d = markRaw(monaco.editor.create(el.right, o));
      keep(d.onDidFocusEditorText(r.rightFocus));
      keep(d.onDidChangeCursorPosition(r.cursor));
      keep(d.onDidChangeModelContent(r.rightContent));
      keep(d.onDidBlurEditorText(r.rightBlur));
      keep(
        d.onContextMenu((e) => {
          e.event.preventDefault();
          e.event.stopPropagation();
        }),
      );
      instance2 = d;
    }
    return released ? null : instance2;
  }

  let observer: ResizeObserver | null = null;
  const container = el.main.parentElement;
  if (typeof ResizeObserver !== "undefined" && container) {
    observer = new ResizeObserver(() => r.resize());
    observer.observe(container);
  }

  return {
    instance,
    right: rightEditor,
    diffs: diffEditors,
    get resources() {
      if (released) return 0;
      return disposables.length + (observer ? 1 : 0) + 1 + (instance2 ? 1 : 0) + (diff ? 1 : 0);
    },
    /** Preferences applied to the created editors, the right pane included; those created later take them too. */
    applyPreferences(s) {
      prefs = editorPreferences(s);
      current = s;
      prefsApplied = true;
      // The diff editor keeps Monaco's original scrolling, as at its creation.
      for (const ed of [instance, instance2, diff]) {
        try {
          ed?.updateOptions(ed === diff ? prefs : { ...prefs, ...motionOptions(s, ed === instance) });
        } catch (err) {
          log.debug("[editor] options update skipped:", err);
        }
      }
    },
    /** Explicit layout (`automaticLayout: false`): minimap and word wrap recomputed. */
    relayout() {
      try {
        instance.layout();
        diff?.layout();
      } catch (err) {
        log.debug("[editor] layout skipped:", err);
      }
    },
    dispose() {
      if (released) return;
      released = true;
      observer?.disconnect();
      observer = null;
      for (const j of disposables.splice(0)) {
        try {
          j.dispose();
        } catch (err) {
          log.debug("[editor] already disposed:", err);
        }
      }
      for (const j of [originalModel, instance, instance2, diff]) {
        try {
          if (j && !("isDisposed" in j && j.isDisposed())) j.dispose();
        } catch (err) {
          log.debug("[editor] already disposed:", err);
        }
      }
    },
  };
}
