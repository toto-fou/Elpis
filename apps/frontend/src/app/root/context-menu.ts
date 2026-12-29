// SPDX-License-Identifier: MIT
/** apps/frontend/src/app/root/context-menu.ts — context menu of the chat page (chats, projects, Studio images, files, folders, explorer background): place, focus and keyboard, and the domain its component reads. */
import { nextTick, ref } from "vue";
import type { InjectionKey } from "vue";

import { focusFirst, navigateMenu } from "../../features/chat/page/menu-keyboard";
import { focusKeeper } from "../../utils/focus";
import { useLayer } from "../../utils/layers";

export interface ContextMenuState {
  isOpen: boolean;
  x: number;
  y: number;
  /** Distance from the bottom edge, for a menu that grows upwards; `null`: placed by `y`. */
  bottom: number | null;
  type: string;
  item: ContextMenuItem | null;
}

export interface ContextMenuItem {
  id?: string;
  title?: string;
  path?: string;
  [key: string]: unknown;
}

export interface MenuDomain {
  contextMenu: ContextMenuState;
  onContextMenuKeydown(e: KeyboardEvent): void;
  handleContextAction(action: string): void;
  /** Explorer multi-selection; absent when the editor did not mount. */
  explorerMultiCount?: ((item: ContextMenuItem | null) => number) | undefined;
}

export const MENU_KEY: InjectionKey<MenuDomain> = Symbol("elpis:root:menu");

export function createContextMenu() {
  const contextMenu = ref<ContextMenuState>({
    isOpen: false,
    x: 0,
    y: 0,
    bottom: null,
    type: "",
    item: null,
  });
  const keeper = focusKeeper();

  const menu = (): HTMLElement | null => document.getElementById("custom-context-menu");

  /** Opened at the pointer by right click, or under the "…" button clicked (the row's position when the event has none). */
  function openContextMenu(
    event: MouseEvent | KeyboardEvent,
    type: string,
    item: ContextMenuItem | null,
  ): void {
    let cx = "clientX" in event ? event.clientX : 0;
    let cy = "clientY" in event ? event.clientY : 0;
    let above = cy;
    const trigger = event.currentTarget instanceof Element ? event.currentTarget : null;
    if (trigger && (event.type === "click" || (!cx && !cy)))
      ({ left: cx, bottom: cy, top: above } = trigger.getBoundingClientRect());
    else if (type === "chat") [cx, cy, above] = [cx + 4, cy + 4, above - 4];
    const x = Math.min(cx, window.innerWidth - 234);
    // Real height of the file menu (about ten entries): it does not overflow the bottom.
    const y = Math.max(
      8,
      Math.min(cy, window.innerHeight - (["chat", "project"].includes(type) ? 230 : 360)),
    );
    // The chat menu unfolds its export formats: opened from the lower half, it grows upwards.
    const bottom = type === "chat" && cy > window.innerHeight / 2 ? window.innerHeight - above : null;
    contextMenu.value = { isOpen: true, x, y, bottom, type, item };
    keeper.remember();
    void nextTick(() => focusFirst(menu()));
  }

  function closeContextMenu(): void {
    contextMenu.value.isOpen = false;
    keeper.restore();
  }
  useLayer(() => contextMenu.value.isOpen, closeContextMenu);

  /** Arrows, Home and End between entries; Esc goes through the global cascade. */
  function onContextMenuKeydown(e: KeyboardEvent): void {
    const el = menu();
    if (contextMenu.value.isOpen && el) navigateMenu(e, el);
  }

  return { contextMenu, openContextMenu, closeContextMenu, onContextMenuKeydown };
}
