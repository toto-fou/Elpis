// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/page/menu-keyboard.ts — keyboard for the chat's ARIA menus: own entries of a `role="menu"` (submenus excluded), arrows, Home and End. */

const SELECTOR = '[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]';

/** The menu's own entries, in order, without those of its submenus, hidden parts or disabled ones. */
export function menuEntries(menu: HTMLElement): HTMLElement[] {
  return [...menu.querySelectorAll<HTMLElement>(SELECTOR)].filter(
    (el) =>
      el.closest('[role="menu"]') === menu && !el.closest("[hidden]") && !(el as HTMLButtonElement).disabled,
  );
}

/** Moves focus (up and down arrows wrap, from outside to the first or last, Home, End); true if the key is consumed. */
export function navigateMenu(e: KeyboardEvent, menu: HTMLElement): boolean {
  const items = menuEntries(menu);
  if (!items.length) return false;
  const i = items.indexOf(document.activeElement as HTMLElement);
  let target: HTMLElement | undefined;
  if (e.key === "ArrowDown") target = items[(i + 1) % items.length];
  else if (e.key === "ArrowUp") target = items[(Math.max(i, 0) - 1 + items.length) % items.length];
  else if (e.key === "Home") target = items[0];
  else if (e.key === "End") target = items[items.length - 1];
  if (!target) return false;
  e.preventDefault();
  target.focus();
  return true;
}

export function focusFirst(menu: HTMLElement | null | undefined): void {
  if (menu) menuEntries(menu)[0]?.focus();
}

/** True if focus is inside the element (a menu about to close then returns focus to its button). */
export const containsFocus = (el: HTMLElement | null | undefined): boolean =>
  !!el?.contains(document.activeElement);

export const activeElement = (): HTMLElement | null =>
  document.activeElement instanceof HTMLElement ? document.activeElement : null;
