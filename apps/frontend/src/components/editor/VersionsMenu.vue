<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/editor/VersionsMenu.vue — "Versions" menu at the end of the thread, skin-linked editor: compare the active file (save, last commit, original), its history. -->
<script setup lang="ts">
import { ref } from "vue";

import CompareBlock from "./CompareBlock.vue";
import DropdownMenu from "./DropdownMenu.vue";
import { useEditorDomain } from "../../features/editor/domain";
import { t } from "../../platform/i18n";

const ed = useEditorDomain();
const open = ref(false);

/** Opens the History view, versions of the active file unfolded. */
function historyOfFile(): void {
  ed.openHistoryPanel();
  const active = ed.activeTabPath;
  if (active && !ed.historyEntries[active]) ed.toggleHistoryFile(active);
}
</script>

<template>
  <DropdownMenu v-model="open" :label="t('editor:versions.menu_label')" side="right" width="250px">
    <template #trigger="{ toggle }">
      <button
        type="button"
        class="ed2-btn ed2-btn--petit"
        :class="ed.isDiffView ? 'ed2-btn--actif' : ''"
        :title="t('editor:versions.button_title')"
        aria-haspopup="menu"
        :aria-expanded="open ? 'true' : 'false'"
        @click="toggle"
      >
        <i class="ph ph-clock-counter-clockwise" aria-hidden="true"></i>
        <span>{{ ed.isDiffView ? t("editor:versions.comparison") : t("editor:versions.versions") }}</span>
        <i class="ph ph-caret-down ed2-caret" aria-hidden="true"></i>
      </button>
    </template>
    <template v-if="!ed.activeIsViewer">
      <CompareBlock />
      <div class="ed2-menu__sep"></div>
    </template>
    <button role="menuitem" class="ed2-menu__item" @click="historyOfFile">
      <i class="ph ph-list-bullets" aria-hidden="true"></i
      ><span class="ed2-menu__libelle">{{ t("editor:versions.file_history") }}</span>
    </button>
  </DropdownMenu>
</template>
