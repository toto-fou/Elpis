<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/editor/FilesMenu.vue — "More" menu of the Files view: new folder, import, hidden files, locate, collapse all, refresh. -->
<script setup lang="ts">
import { ref } from "vue";

import DropdownMenu from "./DropdownMenu.vue";
import { useEditorDomain } from "../../features/editor/domain";
import { t } from "../../platform/i18n";

const ed = useEditorDomain();
const open = ref(false);
const REVEAL_KEY = "Alt L";
</script>

<template>
  <DropdownMenu v-model="open" :label="t('editor:files_menu.label')" side="right" width="236px">
    <template #trigger="{ toggle }">
      <button
        type="button"
        class="ed2-vue"
        :title="t('editor:files_menu.label')"
        :aria-label="t('editor:files_menu.label')"
        aria-haspopup="menu"
        :aria-expanded="open ? 'true' : 'false'"
        @click.stop="toggle"
      >
        <i class="ph ph-dots-three" aria-hidden="true"></i>
      </button>
    </template>

    <button role="menuitem" class="ed2-menu__item" @click="ed.createFolder()">
      <i class="ph ph-folder-plus" aria-hidden="true"></i
      ><span class="ed2-menu__libelle">{{ t("editor:files_menu.new_folder") }}</span>
    </button>
    <button role="menuitem" class="ed2-menu__item" @click="ed.triggerSandboxImport('file')">
      <i class="ph ph-upload-simple" aria-hidden="true"></i
      ><span class="ed2-menu__libelle">{{ t("editor:files_menu.import_files") }}</span>
    </button>
    <button role="menuitem" class="ed2-menu__item" @click="ed.triggerSandboxImport('folder')">
      <i class="ph ph-folder-open" aria-hidden="true"></i
      ><span class="ed2-menu__libelle">{{ t("editor:files_menu.import_folder") }}</span>
    </button>

    <div class="ed2-menu__sep"></div>
    <button
      role="menuitemcheckbox"
      class="ed2-menu__item"
      :title="t('editor:files_menu.hidden_title')"
      :aria-checked="ed.showHiddenFiles ? 'true' : 'false'"
      @click="ed.toggleHiddenFiles()"
    >
      <i class="ph" :class="ed.showHiddenFiles ? 'ph-eye' : 'ph-eye-slash'" aria-hidden="true"></i
      ><span class="ed2-menu__libelle">{{ t("editor:files_menu.hidden") }}</span>
      <i v-if="ed.showHiddenFiles" class="ph ph-check" aria-hidden="true"></i>
    </button>
    <button
      role="menuitem"
      class="ed2-menu__item"
      :disabled="!ed.activeTabPath"
      @click="ed.revealActiveInTree()"
    >
      <i class="ph ph-crosshair" aria-hidden="true"></i
      ><span class="ed2-menu__libelle">{{ t("editor:files_menu.reveal") }}</span
      ><kbd class="ed2-kbd">{{ REVEAL_KEY }}</kbd>
    </button>
    <button role="menuitem" class="ed2-menu__item" @click="ed.collapseAllFolders()">
      <i class="ph ph-arrows-in-line-vertical" aria-hidden="true"></i
      ><span class="ed2-menu__libelle">{{ t("editor:files_menu.collapse_all") }}</span>
    </button>
    <button role="menuitem" class="ed2-menu__item" @click="ed.loadSandboxFiles()">
      <i class="ph ph-arrow-clockwise" aria-hidden="true"></i
      ><span class="ed2-menu__libelle">{{ t("editor:files_menu.refresh") }}</span>
    </button>
  </DropdownMenu>
</template>
