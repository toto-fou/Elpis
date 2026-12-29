// SPDX-License-Identifier: MIT
/** apps/frontend/src/utils/focus.ts — focus of dialogs: a keeper (remembers then restores the active element), the Tab trap, arrow keys in a list. */
import { log } from "../platform/log";

interface FocusKeeper {
  remember(): void;
  restore(): void;
}

export const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]):not([type="hidden"]), ' +
  'select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** The focused element; `null` for anything but an HTML element. */
export const activeElement = (): HTMLElement | null =>
  document.activeElement instanceof HTMLElement ? document.activeElement : null;

/** Arrows (round the ends), Home and End move the focus among `items`; true when the key is one of them. */
export function moveFocus(e: KeyboardEvent, items: readonly HTMLElement[]): boolean {
  const i = items.indexOf(document.activeElement as HTMLElement);
  const places: Record<string, number> = { ArrowDown: i + 1, ArrowUp: Math.max(i, 0) - 1, Home: 0, End: -1 };
  const place = places[e.key];
  if (place === undefined) return false;
  e.preventDefault();
  items.at(place % items.length)?.focus();
  return true;
}

/** Remembers the active element when a dialog opens and focuses it again on close if it is still there. */
export function focusKeeper(): FocusKeeper {
  let remembered: HTMLElement | null = null;
  return {
    remember() {
      remembered = activeElement();
    },
    restore() {
      if (remembered && document.contains(remembered)) {
        try {
          remembered.focus();
        } catch (err) {
          log.debug("[focus] element no longer focusable", err);
        }
      }
      remembered = null;
    },
  };
}

/** Tab and Shift+Tab loop inside `container`, over its visible elements. */
export function trapTab(e: KeyboardEvent, container: HTMLElement | null): void {
  if (!container || e.key !== "Tab") return;
  const items = [...container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)].filter(
    (el) => el.offsetParent !== null,
  );
  const first = items[0];
  const last = items[items.length - 1];
  if (!first || !last) return;
  const active = document.activeElement;
  if (e.shiftKey && (active === first || !container.contains(active))) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && active === last) {
    e.preventDefault();
    first.focus();
  }
}
