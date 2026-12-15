// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/shortcuts-help.ts — editor keyboard shortcut help (Ctrl+/ outside code; inside Monaco, Ctrl+/ comments the line). */
import { ref } from "vue";
import type { Ref } from "vue";

import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import type { EditorSettings } from "./instances";

/** A key of a shortcut: literal (Ctrl, P) or a catalogue text (Shift, Click). */
export type KeyCap = string | { readonly text: TextKey };

export interface Shortcut {
  keys: readonly KeyCap[];
  desc: TextKey;
  note?: TextKey;
}

interface ShortcutGroup {
  id: string;
  icon: string;
  title: TextKey;
  items: readonly Shortcut[];
}

const SHIFT = { text: "editor:shortcuts.keys.shift" } as const;
const CLICK = { text: "editor:shortcuts.keys.click" } as const;

const SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  {
    id: "navigation",
    icon: "ph-compass",
    title: "editor:shortcuts.groups.navigation",
    items: [
      { keys: ["Ctrl", "P"], desc: "editor:shortcuts.navigation.quick_open" },
      { keys: ["Ctrl", SHIFT, "F"], desc: "editor:shortcuts.navigation.search_files" },
      { keys: ["Alt", "L"], desc: "editor:shortcuts.navigation.reveal" },
      { keys: ["Alt", "←"], desc: "editor:shortcuts.navigation.back" },
      { keys: ["Alt", "→"], desc: "editor:shortcuts.navigation.forward" },
      { keys: ["Ctrl", "G"], desc: "editor:shortcuts.navigation.go_to_line" },
      {
        keys: ["Ctrl", SHIFT, "O"],
        desc: "editor:shortcuts.navigation.go_to_symbol",
        note: "editor:shortcuts.in_code",
      },
      { keys: ["F12"], desc: "editor:shortcuts.navigation.go_to_definition" },
      { keys: ["Ctrl", "/"], desc: "editor:shortcuts.navigation.show_help" },
    ],
  },
  {
    id: "editing",
    icon: "ph-pencil",
    title: "editor:shortcuts.groups.editing",
    items: [
      { keys: ["Ctrl", "S"], desc: "common:actions.save" },
      { keys: ["Ctrl", "Alt", "S"], desc: "editor:shortcuts.editing.save_all" },
      { keys: [SHIFT, "Alt", "F"], desc: "editor:shortcuts.editing.format" },
      { keys: ["Alt", "\\"], desc: "editor:shortcuts.editing.ai_completion" },
      { keys: ["Ctrl", "F"], desc: "editor:shortcuts.editing.find" },
      { keys: ["Ctrl", "H"], desc: "editor:shortcuts.editing.replace" },
      { keys: ["Ctrl", "D"], desc: "editor:shortcuts.editing.next_occurrence" },
      { keys: ["Alt", CLICK], desc: "editor:shortcuts.editing.add_cursor" },
      {
        keys: ["Ctrl", "/"],
        desc: "editor:shortcuts.editing.toggle_comment",
        note: "editor:shortcuts.in_code",
      },
    ],
  },
  {
    id: "view",
    icon: "ph-monitor",
    title: "editor:shortcuts.groups.view",
    items: [
      { keys: ["Ctrl", "B"], desc: "editor:shortcuts.view.toggle_explorer" },
      { keys: ["Ctrl", "`"], desc: "editor:shortcuts.view.terminal" },
      { keys: ["Ctrl", SHIFT, "P"], desc: "editor:shortcuts.view.command_palette" },
    ],
  },
  {
    id: "tabs",
    icon: "ph-tabs",
    title: "editor:shortcuts.groups.tabs",
    items: [
      { keys: ["Alt", "W"], desc: "editor:shortcuts.tabs.close" },
      { keys: ["Alt", { text: "editor:shortcuts.keys.page_down" }], desc: "editor:shortcuts.tabs.next" },
      { keys: ["Alt", { text: "editor:shortcuts.keys.page_up" }], desc: "editor:shortcuts.tabs.previous" },
      { keys: ["Ctrl", SHIFT, "T"], desc: "editor:shortcuts.tabs.reopen" },
      { keys: [{ text: "editor:shortcuts.keys.middle_click" }], desc: "editor:shortcuts.tabs.close" },
      { keys: [{ text: "editor:shortcuts.keys.drag" }], desc: "editor:shortcuts.tabs.reorder" },
    ],
  },
  {
    id: "tree",
    icon: "ph-tree-structure",
    title: "editor:shortcuts.groups.tree",
    items: [
      { keys: ["↑", "↓"], desc: "editor:shortcuts.tree.previous_next" },
      { keys: ["→", "←"], desc: "editor:shortcuts.tree.open_close" },
      { keys: ["Ctrl", CLICK], desc: "editor:shortcuts.tree.add_selection" },
      { keys: [SHIFT, CLICK], desc: "editor:shortcuts.tree.select_range" },
      { keys: ["F2"], desc: "common:actions.rename" },
      { keys: [{ text: "editor:shortcuts.keys.delete" }], desc: "common:actions.delete" },
    ],
  },
];

/** Text of a key cap in the interface language. */
export function keyLabel(k: KeyCap): string {
  return typeof k === "string" ? k : t(k.text);
}

export function setupEditorShortcutsHelp(settings: Ref<EditorSettings>) {
  const shortcutsModalVisible = ref(false);
  const openShortcutsModal = (): void => {
    shortcutsModalVisible.value = true;
  };
  const closeShortcutsModal = (): void => {
    shortcutsModalVisible.value = false;
  };
  // Capture phase: seen before Monaco; with focus in code, Ctrl+/ stays with it (comments the line).
  function onKey(e: KeyboardEvent): void {
    if (!settings.value?.enable_editor) return;
    if (!((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === "/" || e.key === "?"))) return;
    const active = document.activeElement;
    if (active?.closest?.(".monaco-editor")) return;
    e.preventDefault();
    if (shortcutsModalVisible.value) closeShortcutsModal();
    else openShortcutsModal();
  }
  window.addEventListener("keydown", onKey, true);
  return {
    shortcutsModalVisible,
    shortcutGroups: SHORTCUT_GROUPS,
    openShortcutsModal,
    closeShortcutsModal,
    disposeShortcutsHelp: () => window.removeEventListener("keydown", onKey, true),
  };
}
