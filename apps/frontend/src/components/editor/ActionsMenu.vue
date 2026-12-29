<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/editor/ActionsMenu.vue — "More" menu of the skin-linked editor, grouped by gesture: file, compare, view, sandbox, then shortcuts and settings. -->
<script setup lang="ts">
import { computed } from "vue";

import CompareBlock from "./CompareBlock.vue";
import DropdownMenu from "./DropdownMenu.vue";
import DropdownRow from "./DropdownRow.vue";
import { useEditorDomain } from "../../features/editor/domain";
import { t } from "../../platform/i18n";

const ed = useEditorDomain();
const code = computed(() => ed.editorMode === "code");
const file = computed(() => code.value && !!ed.activeTabPath && !ed.activeIsViewer);
const splitOn = (mode: string): boolean => ed.splitView && ed.splitMode === mode;

/** Closes the menu before switching: it disappears with the interface and would not close on its own. */
function classicEditor(): void {
  ed.showEditorMore = false;
  void ed.persistEditorUi("classic");
}
const KEYS = { save: "Ctrl S", saveAll: "Ctrl Alt S", terminal: "Ctrl `", shortcuts: "Ctrl /" } as const;
</script>

<template>
  <DropdownMenu v-model="ed.showEditorMore" :label="t('editor:actions_menu.label')" width="272px">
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
    <DropdownRow
      icon="ph-floppy-disk"
      :keys="KEYS.save"
      :disabled="!file || ed.isTypingEffect"
      @click="ed.saveEditorContent()"
    >
      {{ t("common:actions.save") }}
    </DropdownRow>
    <DropdownRow
      icon="ph-floppy-disk-back"
      :keys="KEYS.saveAll"
      :disabled="!ed.dirtyTabs.size"
      @click="ed.saveAllTabs()"
    >
      {{ t("editor:shortcuts.editing.save_all") }}
    </DropdownRow>
    <DropdownRow v-if="file && ed.canRunActive()" icon="ph-play" @click="ed.runActiveFile()">
      {{ t("editor:actions_menu.run") }}
    </DropdownRow>

    <template v-if="file">
      <div class="ed2-menu__sep"></div>
      <CompareBlock />
    </template>

    <div class="ed2-menu__sep"></div>
    <div class="ed2-menu__titre">{{ t("editor:shortcuts.groups.view") }}</div>
    <DropdownRow
      v-if="code"
      icon="ph-terminal-window"
      :keys="KEYS.terminal"
      :checked="ed.showTerminal"
      @click="ed.toggleTerminal()"
    >
      {{ t("editor:shortcuts.view.terminal") }}
    </DropdownRow>
    <DropdownRow v-if="file" icon="ph-columns" :checked="splitOn('code')" @click="ed.toggleSplit()">
      {{ t("editor:actions_menu.split") }}
    </DropdownRow>
    <DropdownRow
      v-if="code && (ed.isCurrentFileMd || ed.isCurrentFileSvg)"
      icon="ph-eye"
      :checked="splitOn('render')"
      @click="ed.toggleSplitRender()"
    >
      {{
        ed.isCurrentFileMd ? t("editor:actions_menu.preview_markdown") : t("editor:actions_menu.preview_svg")
      }}
    </DropdownRow>
    <DropdownRow
      v-if="code && ed.settings.enable_preview && !ed.activeIsViewer"
      icon="ph-browsers"
      :checked="splitOn('preview')"
      @click="ed.toggleSplitPreview()"
    >
      {{ t("editor:actions_menu.preview_beside") }}
    </DropdownRow>

    <div class="ed2-menu__sep"></div>
    <div class="ed2-menu__titre">{{ t("editor:actions_menu.sandbox") }}</div>
    <DropdownRow icon="ph-clock-counter-clockwise" @click="ed.openHistoryPanel()">
      {{ t("editor:actions_menu.session_history") }}
    </DropdownRow>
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
    <DropdownRow icon="ph-keyboard" :keys="KEYS.shortcuts" @click="ed.openShortcutsModal()">
      {{ t("editor:actions_menu.shortcuts") }}
    </DropdownRow>
    <DropdownRow icon="ph-squares-four" @click="classicEditor">
      {{ t("editor:actions_menu.classic_editor") }}
    </DropdownRow>
  </DropdownMenu>
</template>
