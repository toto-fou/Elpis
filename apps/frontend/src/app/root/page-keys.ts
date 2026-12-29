// SPDX-License-Identifier: MIT
/** apps/frontend/src/app/root/page-keys.ts — keyboard of both pages: Tab trap and focus keeper of the large windows, Escape handed to the page's own cascade (topmost first). */
import { nextTick, watch } from "vue";
import type { Ref, WatchSource } from "vue";

import { focusKeeper, trapTab, FOCUSABLE_SELECTOR } from "../../utils/focus";

/** Event marked by the cascade: the editor's fullscreen fallback does not replay the same Esc. */
interface CascadeEvent extends KeyboardEvent {
  _elpisCascadeSaw?: boolean;
  /** Set when the cascade consumed the Esc: the composer's questionnaire does not close too. */
  _elpisEscapeTaken?: boolean;
}

// A window fading out is no longer the open window: no focus, no Tab trap.
const MODAL = ":is([data-a11y-modal], [data-apercu-skin]):not(.modal-leave-active)";
/** Window on top: the last of the page (Settings comes first in it). */
const topWindow = (): HTMLElement | null => [...document.querySelectorAll<HTMLElement>(MODAL)].at(-1) ?? null;

/** When `open` turns true the window on top takes the focus, unless it already has it; when it turns false the focus goes back. */
export function holdFocus(open: WatchSource<boolean>): void {
  const keeper = focusKeeper();
  watch(open, (on) => {
    if (!on) return keeper.restore();
    keeper.remember();
    void nextTick(() => {
      const top = topWindow();
      if (!top?.contains(document.activeElement))
        top?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR)?.focus();
    });
  });
}

/** A step of the cascade: closes its window, panel or menu if it is open, and says whether it was. */
export const layer = (open: () => unknown, close: () => unknown) => (): boolean => {
  if (!open()) return false;
  void close();
  return true;
};

/** The same for what a single flag shows (absent: its module is not mounted). */
export const flagLayer = (flag: () => Ref<boolean> | undefined): (() => boolean) =>
  layer(
    () => flag()?.value,
    () => {
      const shown = flag();
      if (shown) shown.value = false;
    },
  );

interface PageKeys {
  /** True while a large window keeps Tab; a dialog, a menu or a viewer above it has its own trap. */
  tabHeld(): boolean;
  /** Closes the topmost element; true if there was one. */
  escape(e: KeyboardEvent): boolean;
  other?(e: KeyboardEvent): void;
}

/** Listener to install in capture, before the browser's and the components' handlers. */
export function pageKeys(page: PageKeys): (e: KeyboardEvent) => void {
  return (e: CascadeEvent) => {
    if (e.isComposing) return;
    if (e.key === "Tab" && page.tabHeld()) trapTab(e, topWindow());
    if (e.key === "Escape" && !e.ctrlKey && !e.metaKey) {
      // No preventDefault: Monaco and the dropdown lists need it too.
      e._elpisCascadeSaw = true;
      if (page.escape(e)) e._elpisEscapeTaken = true;
      return;
    }
    page.other?.(e);
  };
}
