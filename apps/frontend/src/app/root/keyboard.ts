// SPDX-License-Identifier: MIT
/** apps/frontend/src/app/root/keyboard.ts — keyboard of the chat page: large windows that hold the focus, Esc cascade (topmost window first, the page last), Ctrl+Shift+O, and the approval card's keys while nothing has the focus. */
import { computed } from "vue";
import type { Ref } from "vue";

import { skinPreview, closeSkinPreview } from "../../features/settings/personal-skins";
import { closeOpenLayer } from "../../utils/layers";
import type { ModalState } from "./chrome";
import type { ContextMenuState } from "./context-menu";
import { flagLayer, holdFocus, layer, pageKeys } from "./page-keys";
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

const isOn = (r: { value: unknown } | null | undefined): boolean => !!r?.value;

export function createKeyboard(s: KeyboardState) {
  const m = s.modules;
  const { chat: c, settings: r, editor: ed, skills: sk } = m;

  // Large windows (overlay [data-a11y-modal]): one shared keeper rather than one per window.
  const largeModalOpen = computed(
    () =>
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
      isOn(ed?.showGitCloneModal) ||
      isOn(ed?.showGitRemoteModal) ||
      isOn(ed?.showGitAuth) ||
      isOn(ed?.showGitMergeModal) ||
      isOn(m.routines?.routineIsEditing) ||
      (s.currentView.value === "projects" && isOn(m.projects?.openProject)),
  );

  holdFocus(largeModalOpen);
  // Window over Settings (z-[6000]: skin preview, guide, share, template trial): it takes the focus and wins the Tab trap while open.
  holdFocus(
    () =>
      skinPreview.value !== null ||
      (isOn(r?.showSettingsModal) &&
        (isOn(r?.showHelpModal) || isOn(r?.isShareModalOpen) || !!c?.templateFill.open)),
  );

  /** A window, a composer menu or Monaco waits for this Esc: dictation and playback go on. */
  const voiceWaits = (): boolean =>
    largeModalOpen.value ||
    isOn(c?.showSlash) ||
    isOn(c?.showMentionDropdown) ||
    isOn(c?.showComposerPlus) ||
    !!document.activeElement?.closest(".monaco-editor");

  // From the top of the page down. `byKey`: Escape itself, which also stops dictation and playback.
  const layers: readonly ((byKey: boolean) => boolean)[] = [
    // Confirmation or input window: top of the stack, gate of every destructive action.
    layer(
      () => s.modalState.value.isOpen,
      () => s.handleModalCancel(),
    ),
    // Skin preview: opened from the chat or Settings, it closes before them.
    layer(() => skinPreview.value, closeSkinPreview),
    layer(
      () => c?.imageViewer.value,
      () => c?.closeImageViewer(),
    ),
    (byKey) => byKey && !voiceWaits() && !!c?.voiceEscape(),
    // Capturing handler: a window's inner menus go before the window itself.
    layer(
      () => sk?.showSkillImportMenu.value,
      () => sk?.closeSkillImportMenu(),
    ),
    layer(
      () => r?.netMenuOpen.value,
      () => r?.closeNetMenu(),
    ),
    // Secrets table (⋯ menu, confirmation, panel, creation): closed before its window.
    () => isOn(r?.showSettingsModal) && r?.settingsTab.value === "secrets" && r.accountSecrets.closeLayer(),
    layer(
      () => c?.assistantForm.value.open,
      () => c && (c.assistantForm.value.open = false),
    ),
    layer(
      () => c?.toolInfo.value,
      () => c?.closeToolInfo(),
    ),
    layer(
      () => c?.runDetails.value,
      () => c?.closeRunDetails(),
    ),
    // Over Settings: the template window, the guide and the share window, then the menus and panels of its pages.
    layer(
      () => c?.templateFill.open,
      () => c?.cancelTemplateFill(),
    ),
    flagLayer(() => r?.showHelpModal),
    flagLayer(() => r?.isShareModalOpen),
    layer(
      () => r?.showSettingsModal.value,
      () => closeOpenLayer() || r?.closeSettings(),
    ),
    layer(
      () => r?.showMcpManagerModal.value,
      () => r?.closeMcpManager(),
    ),
    flagLayer(() => s.showInfoModal),
    flagLayer(() => c?.showModelProps),
    layer(
      () => c?.taskModal.value,
      () => c?.closeTaskModal(),
    ),
    flagLayer(() => m.ax?.showAxModal),
    layer(
      () => ed?.quickOpenVisible.value,
      () => ed?.closeQuickOpen(),
    ),
    layer(
      () => ed?.shortcutsModalVisible.value,
      () => ed?.closeShortcutsModal(),
    ),
    flagLayer(() => ed?.showGitCloneModal),
    flagLayer(() => ed?.showGitRemoteModal),
    flagLayer(() => ed?.showGitAuth),
    flagLayer(() => ed?.showGitMergeModal),
    layer(
      () => s.imgZoom.value,
      () => (s.imgZoom.value = null),
    ),
    flagLayer(() => ed?.showEditorMore),
    flagLayer(() => ed?.showImportMenu),
    flagLayer(() => ed?.showTabsOverflow),
    layer(
      () => ed?.tabCtxMenu.value.show,
      () => ed?.closeTabCtxMenu(),
    ),
    closeOpenLayer,
    // Composer menus: the input closes them too late (capture listener here).
    layer(
      () => c?.showSlash.value,
      () => c?.slashDismiss(),
    ),
    layer(
      () => c?.showMentionDropdown.value,
      () => c?.closeMentionDropdown(),
    ),
    // Sub-menu open in the model menu ("⋯" actions, effort): the menu closes it itself, focus returned to its row.
    (byKey) =>
      byKey &&
      isOn(c?.showModelManager) &&
      !!document.querySelector("[data-sous-menu-modele]:not([inert])") &&
      !!document.activeElement?.closest("[data-model-manager]"),
    flagLayer(() => c?.showSamplingPanel),
    flagLayer(() => c?.showMcpPanel),
    flagLayer(() => c?.showComposerPlus),
    flagLayer(() => c?.showApprovalMenu),
    flagLayer(() => c?.showModelManager),
    flagLayer(() => s.showNotifPanel),
    flagLayer(() => r?.showSharedPrompts),
    (byKey) => {
      if (byKey || !ed?.editorFullscreen.value) return false;
      ed.exitEditorFullscreen();
      return true;
    },
    // Form over its page: unsaved changes ask first.
    layer(
      () => s.currentView.value === "routines" && m.routines?.routineIsEditing.value,
      () => m.routines?.cancelRoutineEdit(),
    ),
    layer(
      () => s.currentView.value === "agents" && r?.agentForm.value,
      () => r?.leaveAgentForm(),
    ),
  ];

  /** Closes the topmost window, panel or menu over the page; true if there was one. */
  const closeTopLayer = (byKey: boolean): boolean => layers.some((close) => close(byKey));

  /** Key of the approval card waiting in the chat shown, while nothing has the focus (else the composer gets it). */
  const approvalKey = (e: KeyboardEvent): boolean =>
    s.currentView.value === "chat" &&
    !ed?.editorFullscreen.value &&
    e.target === document.body &&
    !!c?.approvalKeydown(e);

  /** Esc: closes the topmost element and stops; true if it was consumed. */
  function escape(e: KeyboardEvent): boolean {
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
    return approvalKey(e);
  }

  /** Ctrl/Cmd+Shift+O: new chat (Ctrl+N belongs to the browser); in Monaco it is "Go to symbol". */
  function newChatKey(e: KeyboardEvent): void {
    if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || (e.key !== "O" && e.key !== "o")) return;
    if (document.activeElement?.closest(".monaco-editor")) return;
    e.preventDefault();
    // No new chat under a window: its guards would be skipped.
    if (s.modalState.value.isOpen || isOn(r?.showSettingsModal)) return;
    void c?.startNewChat();
  }

  const onGlobalKeydown = pageKeys({
    // The windows on top (confirmation, menu, images) keep their own trap.
    tabHeld: () =>
      (largeModalOpen.value || skinPreview.value !== null) &&
      !isOn(c?.imageViewer) &&
      !s.modalState.value.isOpen &&
      !s.contextMenu.value.isOpen,
    escape,
    other: (e) => {
      newChatKey(e);
      if (!largeModalOpen.value && !s.modalState.value.isOpen && !s.contextMenu.value.isOpen) approvalKey(e);
    },
  });

  return { onGlobalKeydown, largeModalOpen, closeTopLayer };
}
