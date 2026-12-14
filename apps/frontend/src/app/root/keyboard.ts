// SPDX-License-Identifier: MIT
/** apps/frontend/src/app/root/keyboard.ts — page-wide keyboard: Tab trap and focus keeper of the large modals, Esc cascade (topmost window first, the page last), Alt+I and Ctrl+Shift+O. */
import { computed, nextTick, watch } from "vue";
import type { Ref } from "vue";

import { closeOpenLayer } from "../../features/editor/layers";
import { skinPreview, closeSkinPreview } from "../../features/settings/personal-skins";
import { focusKeeper, trapTab, FOCUSABLE_SELECTOR } from "../../utils/focus";
import type { ModalState, ContextMenuState } from "./chrome";
import type { Modules } from "./types";

export interface KeyboardState {
  readonly modules: Modules;
  readonly modalState: Ref<ModalState>;
  readonly contextMenu: Ref<ContextMenuState>;
  readonly showInfoModal: Ref<boolean>;
  readonly imgZoom: Ref<string | null>;
  readonly showNotifPanel: Ref<boolean>;
  readonly pagesMenuOpen: Ref<boolean>;
  readonly currentView: Ref<string>;
  readonly inputMessage: Ref<string>;
  readonly inputRef: Ref<HTMLTextAreaElement | null>;
  handleModalCancel(): void;
  closeContextMenu(): void;
}

/** Event marked by the cascade: the editor's fullscreen fallback does not replay the same Esc. */
interface CascadeEvent extends KeyboardEvent {
  _elpisCascadeSaw?: boolean;
  /** Set when the cascade consumed the Esc: the composer's questionnaire does not close too. */
  _elpisEscapeTaken?: boolean;
}

const isOn = (r: { value: unknown } | null | undefined): boolean => !!r?.value;

// A window fading out is no longer the open window: no focus, no Tab trap.
const MODAL = "[data-a11y-modal]:not(.modal-leave-active)";
const SKIN_PREVIEW = "[data-apercu-skin]:not(.modal-leave-active)";

export function createKeyboard(s: KeyboardState) {
  const m = s.modules;
  const keeper = focusKeeper();

  // Large windows (overlay [data-a11y-modal]): one shared keeper rather than one per window.
  const largeModalOpen = computed(() => {
    const r = m.settings;
    const c = m.chat;
    const a = m.admin;
    const e = m.editor;
    return !!(
      isOn(r?.showSettingsModal) ||
      isOn(r?.showMcpManagerModal) ||
      isOn(r?.isShareModalOpen) ||
      isOn(r?.showHelpModal) ||
      s.showInfoModal.value ||
      isOn(c?.showModelProps) ||
      isOn(c?.taskModal) ||
      isOn(c?.toolInfo) ||
      isOn(c?.runDetails) ||
      !!c?.assistantForm.value.open ||
      isOn(a?.showAxModal) ||
      isOn(e?.showGitCloneModal) ||
      isOn(e?.showGitRemoteModal) ||
      isOn(e?.showGitPushAuth) ||
      isOn(e?.showGitMergeModal) ||
      isOn(a?.resetTarget) ||
      isOn(m.auth?.showNewUserModal) ||
      isOn(m.routines?.routineIsEditing)
    );
  });

  watch(largeModalOpen, (open) => {
    if (!open) {
      keeper.restore();
      return;
    }
    keeper.remember();
    void nextTick(() => {
      const overlay = document.querySelector(MODAL);
      // A window that already took the focus is not overridden.
      if (!overlay || overlay.contains(document.activeElement)) return;
      overlay.querySelector<HTMLElement>(FOCUSABLE_SELECTOR)?.focus();
    });
  });

  // Skin preview (z-[6000], above Settings): it takes the focus and wins the Tab trap while open.
  const previewKeeper = focusKeeper();
  watch(
    () => skinPreview.value !== null,
    (open) => {
      if (!open) {
        previewKeeper.restore();
        return;
      }
      previewKeeper.remember();
      void nextTick(() => {
        document.querySelector(SKIN_PREVIEW)?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR)?.focus();
      });
    },
  );

  /** Esc: closes the topmost element and stops; true if it was consumed. */
  function escapeCascade(e: KeyboardEvent): boolean {
    const c = m.chat;
    const r = m.settings;
    const a = m.admin;
    const ed = m.editor;
    // Confirmation or input window: top of the stack, gate of every destructive action.
    if (s.modalState.value.isOpen) {
      s.handleModalCancel();
      return true;
    }
    // Skin preview: opened from the chat or Settings, it closes before them.
    if (skinPreview.value) {
      closeSkinPreview();
      return true;
    }
    if (c?.imageViewer.value) {
      c.closeImageViewer();
      return true;
    }
    if (c?.imageGallery.value) {
      c.closeImageGallery();
      return true;
    }
    // Voice very high (dictation, playback), unless a window, a composer menu or Monaco is waiting for this Esc.
    const active = document.activeElement;
    const elsewhere =
      largeModalOpen.value ||
      isOn(c?.showSlash) ||
      isOn(c?.showMentionDropdown) ||
      isOn(c?.showComposerPlus) ||
      !!active?.closest(".monaco-editor");
    if (!elsewhere && c?.voiceEscape()) return true;
    // Capturing handler: a window's inner menus go before the window itself.
    const sk = m.skills;
    if (sk?.showSkillImportMenu.value) {
      sk.closeSkillImportMenu();
      return true;
    }
    if (r?.netMenuOpen.value) {
      r.closeNetMenu();
      return true;
    }
    if (a?.paletteOpen.value) {
      a.closePalette();
      return true;
    }
    if (a?.adminMeOpen.value) {
      a.adminMeOpen.value = false;
      return true;
    }
    if (a?.dashMenu.value) {
      a.dashMenu.value = null;
      return true;
    }
    // Secrets table (⋯ menu, confirmation, panel, creation): closed before its window or page.
    if (a?.adminTab.value === "secrets" && a.secretsInstance.closeLayer()) return true;
    if (r?.showSettingsModal.value && r.settingsTab.value === "secrets" && r.accountSecrets.closeLayer())
      return true;
    if (a?.engineDrawer.value) {
      a.closeEngineDrawer();
      return true;
    }
    if (a?.resetTarget.value) {
      a.resetTarget.value = null;
      return true;
    }
    if (m.auth?.showNewUserModal.value) {
      m.auth.showNewUserModal.value = false;
      return true;
    }
    if (c?.assistantForm.value.open) {
      c.assistantForm.value.open = false;
      return true;
    }
    if (c?.toolInfo.value) {
      c.closeToolInfo();
      return true;
    }
    if (c?.runDetails.value) {
      c.closeRunDetails();
      return true;
    }
    // Transfer: closable only once finished.
    const tr = a?.transferModal.value;
    if (tr?.active && (tr.done || tr.error)) {
      a?.closeTransferModal();
      return true;
    }
    if (r?.showSettingsModal.value) {
      void r.closeSettings();
      return true;
    }
    if (r?.showMcpManagerModal.value) {
      r.closeMcpManager();
      return true;
    }
    if (r?.isShareModalOpen.value) {
      r.isShareModalOpen.value = false;
      return true;
    }
    if (r?.showHelpModal.value) {
      r.showHelpModal.value = false;
      return true;
    }
    if (s.showInfoModal.value) {
      s.showInfoModal.value = false;
      return true;
    }
    if (c?.showModelProps.value) {
      c.showModelProps.value = false;
      return true;
    }
    if (c?.taskModal.value) {
      c.closeTaskModal();
      return true;
    }
    if (a?.showAxModal.value) {
      a.showAxModal.value = false;
      return true;
    }
    if (ed?.quickOpenVisible.value) {
      ed.closeQuickOpen();
      return true;
    }
    if (ed?.shortcutsModalVisible.value) {
      ed.closeShortcutsModal();
      return true;
    }
    for (const modal of [
      ed?.showGitCloneModal,
      ed?.showGitRemoteModal,
      ed?.showGitPushAuth,
      ed?.showGitMergeModal,
    ]) {
      if (modal?.value) {
        modal.value = false;
        return true;
      }
    }
    if (s.imgZoom.value) {
      s.imgZoom.value = null;
      return true;
    }
    for (const pop of [ed?.showEditorMore, ed?.showImportMenu, ed?.showTabsOverflow]) {
      if (pop?.value) {
        pop.value = false;
        return true;
      }
    }
    if (ed?.tabCtxMenu.value.show) {
      ed.closeTabCtxMenu();
      return true;
    }
    if (closeOpenLayer()) return true;
    // Composer menus: the input closes them too late (capture listener here).
    if (c?.showSlash.value) {
      c.slashDismiss();
      return true;
    }
    if (c?.showMentionDropdown.value) {
      c.closeMentionDropdown();
      return true;
    }
    // Sub-menu open in the model menu ("⋯" actions, effort): the menu closes it itself, focus returned to its row.
    if (
      c?.showModelManager.value &&
      document.querySelector("[data-sous-menu-modele]:not([inert])") &&
      document.activeElement?.closest("[data-model-manager]")
    )
      return true;
    for (const panel of [c?.showSamplingPanel, c?.showMcpPanel, c?.showComposerPlus]) {
      if (panel?.value) {
        panel.value = false;
        return true;
      }
    }
    // Images mode: popover first, then leaving the mode when the empty input has the focus.
    if (c) {
      const ta = s.inputRef.value;
      const empty = !(s.inputMessage.value || "").trim();
      if (c.imageEscape(empty, !!ta && document.activeElement === ta)) return true;
    }
    if (c?.showModelManager.value) {
      c.showModelManager.value = false;
      return true;
    }
    const effort = c?.showReasoningEffortMenu as Ref<boolean> | undefined;
    if (effort?.value) {
      effort.value = false;
      return true;
    }
    if (s.showNotifPanel.value) {
      s.showNotifPanel.value = false;
      return true;
    }
    if (s.pagesMenuOpen.value) {
      s.pagesMenuOpen.value = false;
      return true;
    }
    if (r?.showSharedPrompts.value) {
      r.showSharedPrompts.value = false;
      return true;
    }
    if (s.contextMenu.value.isOpen) {
      s.closeContextMenu();
      return true;
    }
    // Fullscreen pages last: a window opened on top closes first.
    const view = s.currentView.value;
    if (view === "routines") {
      const ro = m.routines;
      // Editor dialog open: Esc closes it (unsaved changes ask first); otherwise back to the chat.
      if (ro?.routineIsEditing.value) void ro.cancelRoutineEdit();
      else if (ro) ro.closeRoutinesPage();
      else s.currentView.value = "chat";
      return true;
    }
    if (view === "agents") {
      // In the sheet, Esc goes back to the grid; on the grid, to the chat.
      if (r?.agentForm.value) void r.leaveAgentForm();
      else s.currentView.value = "chat";
      return true;
    }
    if (view === "studio") {
      const sc = m.studioChat;
      if (sc?.studioTextModal.value) {
        sc.textModalCancel();
        return true;
      }
      if (sc?.studioCtxMenu.value) {
        sc.closeStudioCtx();
        return true;
      }
      if (sc?.studioDragFrom.value) {
        sc.cancelStudioDrag();
        return true;
      }
      if (m.studio) m.studio.closeStudio();
      else s.currentView.value = "chat";
      return true;
    }
    // Editor fullscreen last; an Esc consumed by Monaco (search, suggestions) does not leave it.
    if (ed?.editorFullscreen.value) {
      if (ed.monacoConsumesEscape(e)) return true;
      ed.exitEditorFullscreen();
      return true;
    }
    return false;
  }

  function onGlobalKeydown(ev: KeyboardEvent): void {
    const e = ev as CascadeEvent;
    const c = m.chat;
    const r = m.settings;
    // Tab trap of the open large window; the windows on top (confirmation, menu, images) keep their own.
    const imageDialog = isOn(c?.imageViewer) || isOn(c?.imageGallery);
    if (
      e.key === "Tab" &&
      (largeModalOpen.value || skinPreview.value !== null) &&
      !imageDialog &&
      !s.modalState.value.isOpen &&
      !s.contextMenu.value.isOpen
    ) {
      const overlay =
        document.querySelector<HTMLElement>(SKIN_PREVIEW) ?? document.querySelector<HTMLElement>(MODAL);
      if (overlay) trapTab(e, overlay);
    }
    if (e.key === "Escape" && !e.ctrlKey && !e.metaKey) {
      // No preventDefault: Monaco and the dropdown lists need it too.
      e._elpisCascadeSaw = true;
      if (escapeCascade(e)) e._elpisEscapeTaken = true;
      return;
    }
    // Alt+I: Images mode (Ctrl+Shift+I opens the developer tools); e.key keeps the macOS dead key.
    const inTerminalOrEditor =
      e.target instanceof Element ? e.target.closest(".xterm, .monaco-editor") : null;
    if (
      e.altKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.shiftKey &&
      (e.key === "i" || e.key === "I") &&
      !inTerminalOrEditor &&
      s.currentView.value === "chat" &&
      c?.imageAvailable.value
    ) {
      if (s.modalState.value.isOpen || isOn(r?.showSettingsModal)) return;
      e.preventDefault();
      void c.toggleImageMode();
      return;
    }
    // Ctrl/Cmd+Shift+O: new chat (Ctrl+N belongs to the browser); in Monaco it is "Go to symbol".
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "O" || e.key === "o")) {
      if (document.activeElement?.closest(".monaco-editor")) return;
      e.preventDefault();
      // No new chat under a window: its guards would be skipped.
      if (s.modalState.value.isOpen || isOn(r?.showSettingsModal)) return;
      s.currentView.value = "chat";
      void c?.startNewChat();
    }
  }

  return { onGlobalKeydown, largeModalOpen };
}
