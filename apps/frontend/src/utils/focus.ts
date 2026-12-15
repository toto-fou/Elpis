// SPDX-License-Identifier: MIT
/** apps/frontend/src/utils/focus.ts — focus of dialogs: a keeper (remembers then restores the active element) and the Tab trap. */
import { log } from "../platform/log";

interface FocusKeeper {
  remember(): void;
  restore(): void;
}

export const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]):not([type="hidden"]), ' +
  'select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Remembers the active element when a dialog opens and focuses it again on close if it is still there. */
export function focusKeeper(): FocusKeeper {
  let remembered: HTMLElement | null = null;
  return {
    remember() {
      remembered = document.activeElement instanceof HTMLElement ? document.activeElement : null;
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
