// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/page/menu-keyboard.ts — keyboard for the chat's ARIA menus: own entries of a `role="menu"` (submenus excluded), arrows, Home and End. */
import { moveFocus } from "../../../utils/focus";

const SELECTOR = '[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]';

/** The menu's own entries, in order, without those of its submenus, hidden parts or disabled ones. */
function menuEntries(menu: HTMLElement): HTMLElement[] {
  return [...menu.querySelectorAll<HTMLElement>(SELECTOR)].filter(
    (el) =>
      el.closest('[role="menu"]') === menu && !el.closest("[hidden]") && !(el as HTMLButtonElement).disabled,
  );
}

/** Moves focus (up and down arrows wrap, from outside to the first or last, Home, End); true if the key is consumed. */
export function navigateMenu(e: KeyboardEvent, menu: HTMLElement): boolean {
  const items = menuEntries(menu);
  return items.length > 0 && moveFocus(e, items);
}

export function focusFirst(menu: HTMLElement | null | undefined): void {
  if (menu) menuEntries(menu)[0]?.focus();
}

/** True if focus is inside the element (a menu about to close then returns focus to its button). */
export const containsFocus = (el: HTMLElement | null | undefined): boolean =>
  !!el?.contains(document.activeElement);
