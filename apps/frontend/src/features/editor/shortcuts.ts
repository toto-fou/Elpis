// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/shortcuts.ts — editor keyboard shortcuts, listened in capture (before Monaco, which stops propagation of its keys): Ctrl+S, Ctrl+Shift+T, Ctrl+Shift+F, Ctrl+`, Ctrl+Alt+S, Ctrl+B, Alt+W/PageUp/PageDown/L/←/→; Escape left to Monaco when one of its widgets is open. */
import { log } from "../../platform/log";
import { nextTick } from "vue";
import type { Ref } from "vue";

import type { EditorState } from "./state";
import type { EditorSettings } from "./instances";
import type { EditorLinks, EditorServices } from "./links";

const IS_MAC =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || "");

interface ShortcutCallbacks {
  reopenLast(): unknown;
  toggleTerminal(): unknown;
  saveAll(): unknown;
  navBack(): unknown;
  navForward(): unknown;
}

export function setupEditorShortcuts(
  e: EditorState,
  s: EditorServices,
  l: EditorLinks,
  settings: Ref<EditorSettings>,
  r: ShortcutCallbacks,
) {
  const { monacoRef, showEditor, activeTabPath, openTabs } = e;

  /** True if Escape belongs to Monaco (search, suggestions, rename, multi-cursor…). */
  function monacoConsumesEscape(ev: KeyboardEvent): boolean {
    const target = ev.target as HTMLElement | null;
    const host = target?.closest?.(".monaco-editor");
    if (!target || !host) return false;
    if (
      host.querySelector(
        ".find-widget.visible, .suggest-widget.visible, .parameter-hints-widget.visible, .rename-box, .zone-widget, .peekview-widget",
      )
    )
      return true;
    for (const ed of [monacoRef.instance, monacoRef.instance2, monacoRef.diff?.getModifiedEditor()]) {
      try {
        if (ed && ed.getContainerDomNode().contains(target) && (ed.getSelections() ?? []).length > 1)
          return true;
      } catch (err) {
        log.debug("[editor] multi-selection check skipped:", err);
      }
    }
    return false;
  }

  function focusInEditor(): boolean {
    const ae = document.activeElement;
    if (ae?.closest?.("[data-editor-root]")) return true;
    return e.editorFullscreen.value && (!ae || ae === document.body);
  }

  function cycleTab(dir: number): void {
    const tabs = openTabs.value;
    if (!tabs.length) return;
    const i = tabs.findIndex((t) => t.path === activeTabPath.value);
    const next = tabs[(i + dir + tabs.length) % tabs.length];
    if (next) void l.switchTab(next.path);
  }

  const mod = (ev: KeyboardEvent): boolean => ev.ctrlKey || ev.metaKey;

  // Ctrl+Shift+T: reopens the last closed tab (preferred over the browser's).
  function reopen(ev: KeyboardEvent): void {
    if (!settings.value?.enable_editor) return;
    if (!(mod(ev) && ev.shiftKey && (ev.key === "T" || ev.key === "t"))) return;
    ev.preventDefault();
    void r.reopenLast();
  }

  // Ctrl+S, focus in or out of Monaco: saves the active pane (the service de-duplicates with the Monaco command).
  function save(ev: KeyboardEvent): void {
    if (!settings.value?.enable_editor || !showEditor.value) return;
    if (!(mod(ev) && !ev.shiftKey && !ev.altKey && (ev.key === "s" || ev.key === "S"))) return;
    ev.preventDefault();
    if (e.activePane.value === "right" && e.splitTabPath.value)
      void l.saveEditorContent({ path: e.splitTabPath.value });
    else void l.saveEditorContent();
  }

  // Ctrl+Shift+F: Files tab, search in content.
  function search(ev: KeyboardEvent): void {
    if (!settings.value?.enable_editor) return;
    if (!(mod(ev) && ev.shiftKey && (ev.key === "F" || ev.key === "f"))) return;
    ev.preventDefault();
    showEditor.value = true;
    e.showExplorer.value = true;
    s.git.explorerTab.value = "files";
    e.sandboxSearchMode.value = "content";
    void nextTick(() => {
      const field = document.getElementById("elpis-file-search-input") as HTMLInputElement | null;
      if (field) {
        field.focus();
        field.select();
      }
    });
  }

  // Editor shortcuts; Ctrl+W, Ctrl+Tab and Ctrl+T are reserved by browsers (hence Alt+W, Alt+PageUp/PageDown).
  function editor(ev: KeyboardEvent): void {
    if (!settings.value?.enable_editor || !showEditor.value) return;
    const code = ev.code;
    if (mod(ev) && !ev.altKey && !ev.shiftKey && code === "Backquote") {
      ev.preventDefault();
      ev.stopPropagation();
      void r.toggleTerminal();
      return;
    }
    if (!focusInEditor()) return;
    const ae = document.activeElement as HTMLElement | null;
    if (ae?.closest?.(".xterm")) return;
    const inField =
      !!ae &&
      (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.isContentEditable) &&
      !ae.closest?.(".monaco-editor");
    if (mod(ev) && ev.altKey && !ev.shiftKey && code === "KeyS") {
      ev.preventDefault();
      ev.stopPropagation();
      void r.saveAll();
      return;
    }
    if (mod(ev) && !ev.altKey && !ev.shiftKey && code === "KeyB" && !inField) {
      ev.preventDefault();
      ev.stopPropagation();
      e.showExplorer.value = !e.showExplorer.value;
      return;
    }
    if (ev.altKey && !mod(ev) && !ev.shiftKey) {
      if (ae?.closest?.(".find-widget")) return;
      let handled = true;
      if (code === "KeyW") {
        if (activeTabPath.value) void l.closeTab(activeTabPath.value);
      } else if (code === "PageDown") cycleTab(1);
      else if (code === "PageUp") cycleTab(-1);
      else if (code === "KeyL") l.revealActiveInTree();
      else if (code === "ArrowLeft" && !inField && !IS_MAC) void r.navBack();
      else if (code === "ArrowRight" && !inField && !IS_MAC) void r.navForward();
      else handled = false;
      if (handled) {
        ev.preventDefault();
        ev.stopPropagation();
      }
    }
  }

  const listeners: Array<(ev: KeyboardEvent) => void> = [reopen, save, search, editor];
  for (const f of listeners) window.addEventListener("keydown", f, true);

  return {
    monacoConsumesEscape,
    disposeShortcuts(): void {
      for (const f of listeners) window.removeEventListener("keydown", f, true);
    },
  };
}
