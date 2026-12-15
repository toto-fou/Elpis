// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/interface.ts — editor chosen by the account (per the skin or classic): closed values, normalized reading, displayed UI, setting choice. */

import type { TextKey } from "../../platform/i18n";

export const EDITOR_UIS = ["skin", "classic"] as const;
export type EditorUi = (typeof EDITOR_UIS)[number];

/** The account's choice; absent or unknown: per the skin. */
export function readEditorUi(s: unknown): EditorUi {
  const v = s && typeof s === "object" ? (s as { editor_ui?: unknown }).editor_ui : undefined;
  return v === "classic" ? "classic" : "skin";
}

/** Displayed UI: the skin style if it has an editor sheet, else the classic one. */
export function displayedUi(s: unknown, sheet: string): EditorUi {
  return sheet && readEditorUi(s) === "skin" ? "skin" : "classic";
}

interface InterfaceChoice {
  readonly value: EditorUi;
  readonly label: TextKey;
  readonly help: TextKey;
}

/** Choices offered in Settings, in this order. */
export const EDITOR_UI_CHOICES: readonly InterfaceChoice[] = [
  { value: "skin", label: "editor:interface.skin", help: "editor:interface.skin_help" },
  { value: "classic", label: "editor:interface.classic", help: "editor:interface.classic_help" },
];

export const NO_SKIN_EDITOR_HELP: TextKey = "editor:interface.no_skin_editor";
