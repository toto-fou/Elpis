// SPDX-License-Identifier: MIT
/** apps/frontend/src/app/root/outside-click.ts — a click outside an open menu or panel closes it (context menu, "+", models, effort, network, images, tasks, export, notifications). */
import type { Ref } from "vue";

import type { Modules } from "./types";

interface OutsideClickState {
  readonly modules: Modules;
  readonly isMenuOpen: () => boolean;
  closeMenu(): void;
  readonly showExportMenu: Ref<boolean>;
  readonly showNotifPanel: Ref<boolean>;
}

/** Closes what is open when the click lands outside its anchor (reference element or `data-…` attribute). */
export function createOutsideClick(s: OutsideClickState): (e: MouseEvent) => void {
  return (e) => {
    const target = e.target instanceof Element ? e.target : null;
    const outside = (selector: string): boolean => !target?.closest(selector);
    const outsideOf = (el: HTMLElement | null | undefined): boolean =>
      !!el && !el.contains(e.target as Node | null);
    if (s.isMenuOpen()) s.closeMenu();
    const chat = s.modules.chat;
    if (chat) {
      // The received-shares panel does not close on an outside click (Esc or its cross only).
      if (chat.showComposerPlus.value && outsideOf(chat.composerPlusRef.value))
        chat.showComposerPlus.value = false;
      if (chat.showModelManager.value && outside("[data-model-manager]")) chat.showModelManager.value = false;
      const effort = chat.showReasoningEffortMenu as Ref<boolean> | undefined;
      if (effort?.value && outside("[data-effort-menu]")) effort.value = false;
    }
    const settings = s.modules.settings;
    if (settings?.netMenuOpen.value && outside("[data-net-menu]")) settings.netMenuOpen.value = false;
    if (chat) {
      if (chat.imagePop.value && outside("[data-image-pop]")) chat.imagePop.value = "";
      if (chat.todoPanelOpen.value && outside("[data-todo-flyout]")) chat.todoPanelOpen.value = false;
    }
    if (s.showExportMenu.value && outside("[data-export-menu]")) s.showExportMenu.value = false;
    if (s.showNotifPanel.value && outside("[data-notif-pop]")) s.showNotifPanel.value = false;
  };
}
