// SPDX-License-Identifier: MIT
/** apps/frontend/src/app/root/keyboard.ts — page-wide keyboard: Tab trap and focus keeper of the large modals, Esc cascade (topmost window first, the page last) and Ctrl+Shift+O. */
import { computed, nextTick, watch } from "vue";
import type { Ref, WatchSource } from "vue";

import { skinPreview, closeSkinPreview } from "../../features/settings/personal-skins";
import { focusKeeper, trapTab, FOCUSABLE_SELECTOR } from "../../utils/focus";
import { closeOpenLayer } from "../../utils/layers";
import type { ModalState, ContextMenuState } from "./chrome";
import type { Modules } from "./types";

export interface KeyboardState {
  readonly modules: Modules;
  readonly modalState: Ref<ModalState>;
  readonly contextMenu: Ref<ContextMenuState>;
  readonly showInfoModal: Ref<boolean>;
  readonly imgZoom: Ref<string | null>;
  readonly showNotifPanel: Ref<boolean>;
  readonly currentView: Ref<string>;
  handleModalCancel(): void;
}

/** Event marked by the cascade: the editor's fullscreen fallback does not replay the same Esc. */
interface CascadeEvent extends KeyboardEvent {
  _elpisCascadeSaw?: boolean;
  /** Set when the cascade consumed the Esc: the composer's questionnaire does not close too. */
  _elpisEscapeTaken?: boolean;
}

const isOn = (r: { value: unknown } | null | undefined): boolean => !!r?.value;

// A window fading out is no longer the open window: no focus, no Tab trap.
const MODAL = ":is([data-a11y-modal], [data-apercu-skin]):not(.modal-leave-active)";
/** Window on top: the last of the page (Settings comes first in it). */
const topWindow = (): HTMLElement | null => [...document.querySelectorAll<HTMLElement>(MODAL)].at(-1) ?? null;

/** When `open` turns true the window on top takes the focus, unless it already has it; when it turns false the focus goes back. */
function holdFocus(open: WatchSource<boolean>): void {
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

export function createKeyboard(s: KeyboardState) {
  const m = s.modules;

  // Large windows (overlay [data-a11y-modal]): one shared keeper rather than one per window.
  const largeModalOpen = computed(() => {
    const r = m.settings;
    const c = m.chat;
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
      !!c?.templateFill.open ||
      isOn(m.ax?.showAxModal) ||
      isOn(e?.showGitCloneModal) ||
      isOn(e?.showGitRemoteModal) ||
      isOn(e?.showGitAuth) ||
      isOn(e?.showGitMergeModal) ||
      isOn(m.admin?.resetTarget) ||
      isOn(m.auth?.showNewUserModal) ||
      isOn(m.routines?.routineIsEditing) ||
      (s.currentView.value === "projects" && isOn(m.projects?.openProject))
    );
  });

  holdFocus(largeModalOpen);
  // Window over Settings (z-[6000]: skin preview, guide, share, template trial): it takes the focus and wins the Tab trap while open.
  holdFocus(
    () =>
      skinPreview.value !== null ||
      (isOn(m.settings?.showSettingsModal) &&
        (isOn(m.settings?.showHelpModal) ||
          isOn(m.settings?.isShareModalOpen) ||
          !!m.chat?.templateFill.open)),
  );

  /** Closes the topmost window, panel or menu over the page; true if there was one. `byKey`: Escape itself, which also stops dictation and playback. */
  function closeTopLayer(byKey: boolean): boolean {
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
    // Voice very high (dictation, playback), unless a window, a composer menu or Monaco is waiting for this Esc.
    const active = document.activeElement;
    const elsewhere =
      largeModalOpen.value ||
      isOn(c?.showSlash) ||
      isOn(c?.showMentionDropdown) ||
      isOn(c?.showComposerPlus) ||
      !!active?.closest(".monaco-editor");
    if (byKey && !elsewhere && c?.voiceEscape()) return true;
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
    // Over Settings: the template window, the guide and the share window, then the menus and panels of its pages.
    if (c?.templateFill.open) {
      c.cancelTemplateFill();
      return true;
    }
    for (const modal of [r?.showHelpModal, r?.isShareModalOpen]) {
      if (modal?.value) {
        modal.value = false;
        return true;
      }
    }
    if (r?.showSettingsModal.value) {
      if (!closeOpenLayer()) void r.closeSettings();
      return true;
    }
    if (r?.showMcpManagerModal.value) {
      r.closeMcpManager();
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
    if (m.ax?.showAxModal.value) {
      m.ax.showAxModal.value = false;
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
      ed?.showGitAuth,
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
      byKey &&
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
    if (r?.showSharedPrompts.value) {
      r.showSharedPrompts.value = false;
      return true;
    }
    if (!byKey && ed?.editorFullscreen.value) {
      ed.exitEditorFullscreen();
      return true;
    }
    // Form over its page: unsaved changes ask first.
    if (s.currentView.value === "routines" && m.routines?.routineIsEditing.value) {
      void m.routines.cancelRoutineEdit();
      return true;
    }
    if (s.currentView.value === "agents" && r?.agentForm.value) {
      void r.leaveAgentForm();
      return true;
    }
    return false;
  }

  /** Esc: closes the topmost element and stops; true if it was consumed. */
  function escapeCascade(e: KeyboardEvent): boolean {
    const ed = m.editor;
    // Fullscreen pages last: a window opened on top closes first.
    if (closeTopLayer(true)) return true;
    const view = s.currentView.value;
    if (view === "routines") {
      if (m.routines) m.routines.closeRoutinesPage();
      else s.currentView.value = "chat";
      return true;
    }
    if (view === "studio") {
      // The bar's menu, then the editing space, then back to the chat.
      if (m.studio) return m.studio.studioEscape();
      s.currentView.value = "chat";
      return true;
    }
    if (view === "projects") {
      m.projects?.leaveProjectsPage();
      return true;
    }
    if (view === "agents") {
      s.currentView.value = "chat";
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
    if (ev.isComposing) return;
    const e = ev as CascadeEvent;
    const c = m.chat;
    const r = m.settings;
    // Tab trap of the open large window; the windows on top (confirmation, menu, images) keep their own.
    const imageDialog = isOn(c?.imageViewer);
    if (
      e.key === "Tab" &&
      (largeModalOpen.value || skinPreview.value !== null) &&
      !imageDialog &&
      !s.modalState.value.isOpen &&
      !s.contextMenu.value.isOpen
    ) {
      trapTab(e, topWindow());
    }
    if (e.key === "Escape" && !e.ctrlKey && !e.metaKey) {
      // No preventDefault: Monaco and the dropdown lists need it too.
      e._elpisCascadeSaw = true;
      if (escapeCascade(e)) e._elpisEscapeTaken = true;
      return;
    }
    // Ctrl/Cmd+Shift+O: new chat (Ctrl+N belongs to the browser); in Monaco it is "Go to symbol".
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "O" || e.key === "o")) {
      if (document.activeElement?.closest(".monaco-editor")) return;
      e.preventDefault();
      // No new chat under a window: its guards would be skipped.
      if (s.modalState.value.isOpen || isOn(r?.showSettingsModal)) return;
      void c?.startNewChat();
    }
  }

  return { onGlobalKeydown, largeModalOpen, closeTopLayer };
}
