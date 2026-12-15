<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/editor/ActionsMenu.vue — "More" menu of the skin-linked editor, grouped by gesture: file, compare, view, sandbox, then shortcuts and settings. -->
<script setup lang="ts">
import { computed } from "vue";

import CompareBlock from "./CompareBlock.vue";
import DropdownMenu from "./DropdownMenu.vue";
import { useEditorDomain } from "../../features/editor/domain";
import { t } from "../../platform/i18n";

const ed = useEditorDomain();
const code = computed(() => ed.editorMode === "code");
const file = computed(() => code.value && !!ed.activeTabPath && !ed.activeIsViewer);

/** Closes the menu before switching: it disappears with the interface and would not close on its own. */
function classicEditor(): void {
  ed.showEditorMore = false;
  void ed.persistEditorUi("classic");
}
const KEYS = { save: "Ctrl S", saveAll: "Ctrl Alt S", terminal: "Ctrl `", shortcuts: "Ctrl /" } as const;
</script>

<template>
  <DropdownMenu
    v-model="ed.showEditorMore"
    :label="t('editor:actions_menu.label')"
    side="right"
    width="272px"
  >
    <template #trigger="{ toggle }">
      <button
        type="button"
        class="ed2-btn ed2-btn--icone"
        :title="t('editor:actions_menu.label')"
        :aria-label="t('editor:actions_menu.label')"
        aria-haspopup="menu"
        :aria-expanded="ed.showEditorMore ? 'true' : 'false'"
        @click.stop="toggle"
      >
        <i
          class="ph"
          :class="ed.snapshotBusy !== 'idle' ? 'ph-spinner-gap animate-spin' : 'ph-dots-three'"
          aria-hidden="true"
        ></i>
      </button>
    </template>

    <div class="ed2-menu__titre">{{ t("editor:toolbar.source_file") }}</div>
    <button
      role="menuitem"
      class="ed2-menu__item"
      :disabled="!file || ed.isTypingEffect"
      @click="ed.saveEditorContent()"
    >
      <i class="ph ph-floppy-disk" aria-hidden="true"></i
      ><span class="ed2-menu__libelle">{{ t("common:actions.save") }}</span
      ><kbd class="ed2-kbd">{{ KEYS.save }}</kbd>
    </button>
    <button role="menuitem" class="ed2-menu__item" :disabled="!ed.dirtyTabs.size" @click="ed.saveAllTabs()">
      <i class="ph ph-floppy-disk-back" aria-hidden="true"></i
      ><span class="ed2-menu__libelle">{{ t("editor:shortcuts.editing.save_all") }}</span
      ><kbd class="ed2-kbd">{{ KEYS.saveAll }}</kbd>
    </button>
    <button
      v-if="file && ed.canRunActive()"
      role="menuitem"
      class="ed2-menu__item"
      @click="ed.runActiveFile()"
    >
      <i class="ph ph-play" aria-hidden="true"></i
      ><span class="ed2-menu__libelle">{{ t("editor:actions_menu.run") }}</span>
    </button>

    <template v-if="file">
      <div class="ed2-menu__sep"></div>
      <CompareBlock />
    </template>

    <div class="ed2-menu__sep"></div>
    <div class="ed2-menu__titre">{{ t("editor:shortcuts.groups.view") }}</div>
    <button
      v-if="code"
      role="menuitemcheckbox"
      class="ed2-menu__item"
      :aria-checked="ed.showTerminal ? 'true' : 'false'"
      @click="ed.toggleTerminal()"
    >
      <i class="ph ph-terminal-window" aria-hidden="true"></i
      ><span class="ed2-menu__libelle">{{ t("editor:shortcuts.view.terminal") }}</span
      ><kbd class="ed2-kbd">{{ KEYS.terminal }}</kbd>
    </button>
    <button
      v-if="file"
      role="menuitemcheckbox"
      class="ed2-menu__item"
      :aria-checked="ed.splitView && ed.splitMode === 'code' ? 'true' : 'false'"
      @click="ed.toggleSplit()"
    >
      <i class="ph ph-columns" aria-hidden="true"></i
      ><span class="ed2-menu__libelle">{{ t("editor:actions_menu.split") }}</span>
      <i v-if="ed.splitView && ed.splitMode === 'code'" class="ph ph-check" aria-hidden="true"></i>
    </button>
    <button
      v-if="code && (ed.isCurrentFileMd || ed.isCurrentFileSvg)"
      role="menuitemcheckbox"
      class="ed2-menu__item"
      :aria-checked="ed.splitView && ed.splitMode === 'render' ? 'true' : 'false'"
      @click="ed.toggleSplitRender()"
    >
      <i class="ph ph-eye" aria-hidden="true"></i
      ><span class="ed2-menu__libelle">{{
        ed.isCurrentFileMd ? t("editor:actions_menu.preview_markdown") : t("editor:actions_menu.preview_svg")
      }}</span>
      <i v-if="ed.splitView && ed.splitMode === 'render'" class="ph ph-check" aria-hidden="true"></i>
    </button>
    <button
      v-if="code && ed.settings.enable_preview && !ed.activeIsViewer"
      role="menuitemcheckbox"
      class="ed2-menu__item"
      :aria-checked="ed.splitView && ed.splitMode === 'preview' ? 'true' : 'false'"
      @click="ed.toggleSplitPreview()"
    >
      <i class="ph ph-browsers" aria-hidden="true"></i
      ><span class="ed2-menu__libelle">{{ t("editor:actions_menu.preview_beside") }}</span>
      <i v-if="ed.splitView && ed.splitMode === 'preview'" class="ph ph-check" aria-hidden="true"></i>
    </button>

    <div class="ed2-menu__sep"></div>
    <div class="ed2-menu__titre">{{ t("editor:actions_menu.sandbox") }}</div>
    <button role="menuitem" class="ed2-menu__item" @click="ed.openHistoryPanel()">
      <i class="ph ph-clock-counter-clockwise" aria-hidden="true"></i
      ><span class="ed2-menu__libelle">{{ t("editor:actions_menu.session_history") }}</span>
    </button>
    <button
      v-if="code"
      role="menuitem"
      class="ed2-menu__item"
      :title="t('editor:actions_menu.snapshots_title')"
      @click="ed.toggleSnapshotPanel()"
    >
      <i class="ph ph-camera" aria-hidden="true"></i
      ><span class="ed2-menu__libelle">{{ t("editor:actions_menu.snapshots") }}</span>
      <span v-if="ed.snapshotBusy !== 'idle'" class="ed2-menu__detail">{{
        t("editor:actions_menu.percent", { value: ed.snapshotProgress.pct || 0 })
      }}</span>
    </button>

    <div class="ed2-menu__sep"></div>
    <button role="menuitem" class="ed2-menu__item" @click="ed.openShortcutsModal()">
      <i class="ph ph-keyboard" aria-hidden="true"></i
      ><span class="ed2-menu__libelle">{{ t("editor:actions_menu.shortcuts") }}</span
      ><kbd class="ed2-kbd">{{ KEYS.shortcuts }}</kbd>
    </button>
    <button role="menuitem" class="ed2-menu__item" @click="classicEditor">
      <i class="ph ph-squares-four" aria-hidden="true"></i
      ><span class="ed2-menu__libelle">{{ t("editor:actions_menu.classic_editor") }}</span>
    </button>
  </DropdownMenu>
</template>
