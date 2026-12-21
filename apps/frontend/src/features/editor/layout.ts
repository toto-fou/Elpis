// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/layout.ts — Monaco layout: immediate (the size observer follows what changes later), model reattached after an opening, fullscreen and its exit with Escape. */
import { nextTick, watch } from "vue";
import type { Ref } from "vue";

import { log } from "../../platform/log";
import type { EditorState, Model } from "./state";

interface LayoutCallbacks {
  saveViewState(): void;
  restoreViewState(path: string): boolean;
  modelOk(path: string): boolean;
  model(path: string): Model | undefined;
  prepareContainer(): Promise<unknown>;
  monacoConsumesEscape(e: KeyboardEvent): boolean;
}

export function setupEditorLayout(e: EditorState, showSidebar: () => Ref<boolean>, r: LayoutCallbacks) {
  const { monacoRef, showEditor, splitView, editorFullscreen, showEscapeHint, showEditorMore } = e;

  /** Lays out what is shown, at once; the size changes that follow go through the observer (one layout per frame). */
  function robustLayout(): void {
    monacoRef.instance?.layout();
    monacoRef.diff?.layout();
    if (monacoRef.instance2 && splitView.value) monacoRef.instance2.layout();
  }

  let displayPasses: Array<ReturnType<typeof setTimeout>> = [];
  let hintTimer: ReturnType<typeof setTimeout> | null = null;

  function cancelDisplayPasses(): void {
    for (const id of displayPasses) clearTimeout(id);
    displayPasses = [];
  }

  watch(showEditor, (visible) => {
    cancelDisplayPasses();
    if (!visible) {
      r.saveViewState();
      if (e.isTypingEffect.value && e.activeTabPath.value) e.pathsNeedingReload.add(e.activeTabPath.value);
      return;
    }
    r.prepareContainer().catch((err: unknown) => log.warn("[editor] sandbox init on mount:", err));
    // Safety net: a model lost by Monaco is reattached after the transition.
    displayPasses.push(
      setTimeout(() => {
        if (!showEditor.value) return;
        const ed = monacoRef.instance;
        const path = e.activeTabPath.value;
        if (!ed || !path || !r.modelOk(path)) return;
        const m = r.model(path);
        try {
          if (m && ed.getModel() !== m) {
            ed.setModel(m);
            r.restoreViewState(path);
            robustLayout();
          }
        } catch (err) {
          log.debug("[editor] layout restore skipped:", err);
        }
      }, 330),
    );
  });

  function toggleEditorFullscreen(): void {
    editorFullscreen.value = !editorFullscreen.value;
    if (editorFullscreen.value) {
      showSidebar().value = false;
      showEscapeHint.value = true;
      if (hintTimer) clearTimeout(hintTimer);
      hintTimer = setTimeout(() => {
        showEscapeHint.value = false;
      }, 2500);
    } else {
      showEscapeHint.value = false;
      if (hintTimer) {
        clearTimeout(hintTimer);
        hintTimer = null;
      }
      void nextTick(() => robustLayout());
    }
  }

  /** Exit fullscreen through the root component's Escape cascade. */
  function exitEditorFullscreen(): void {
    if (!editorFullscreen.value) return;
    editorFullscreen.value = false;
    void nextTick(() => robustLayout());
  }

  // Fallback only: the root Escape cascade is the authority (marked event); Monaco and the "+" menu go first.
  function fullscreenEsc(ev: KeyboardEvent): void {
    if (ev.key !== "Escape" || !editorFullscreen.value) return;
    if ((ev as KeyboardEvent & { _elpisCascadeSaw?: boolean })._elpisCascadeSaw) return;
    if (r.monacoConsumesEscape(ev)) return;
    if (showEditorMore.value) {
      showEditorMore.value = false;
      return;
    }
    exitEditorFullscreen();
  }
  let escBound = false;
  function _bindFullscreenEsc(): void {
    if (escBound) return;
    document.addEventListener("keydown", fullscreenEsc);
    escBound = true;
  }
  _bindFullscreenEsc();

  /** Timers and Escape listener removed; the listener is rebound on the next `initMonaco`. */
  function disposeLayout(): void {
    cancelDisplayPasses();
    document.removeEventListener("keydown", fullscreenEsc);
    escBound = false;
  }

  return {
    robustLayout,
    toggleEditorFullscreen,
    exitEditorFullscreen,
    _bindFullscreenEsc,
    disposeLayout,
  };
}
