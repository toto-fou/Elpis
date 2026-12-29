<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/editor/FilesMenu.vue — "More" menu of the Files view: new folder, import, hidden files, locate, collapse all, refresh. -->
<script setup lang="ts">
import { ref } from "vue";

import DropdownMenu from "./DropdownMenu.vue";
import DropdownRow from "./DropdownRow.vue";
import { useEditorDomain } from "../../features/editor/domain";
import { t } from "../../platform/i18n";

const ed = useEditorDomain();
const open = ref(false);
const REVEAL_KEY = "Alt L";
</script>

<template>
  <DropdownMenu v-model="open" :label="t('editor:files_menu.label')" width="236px">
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

    <DropdownRow icon="ph-folder-plus" @click="ed.createFolder()">
      {{ t("editor:files_menu.new_folder") }}
    </DropdownRow>
    <DropdownRow icon="ph-upload-simple" @click="ed.triggerSandboxImport('file')">
      {{ t("editor:files_menu.import_files") }}
    </DropdownRow>
    <DropdownRow icon="ph-folder-open" @click="ed.triggerSandboxImport('folder')">
      {{ t("editor:files_menu.import_folder") }}
    </DropdownRow>

    <div class="ed2-menu__sep"></div>
    <DropdownRow
      :icon="ed.showHiddenFiles ? 'ph-eye' : 'ph-eye-slash'"
      :checked="ed.showHiddenFiles"
      :title="t('editor:files_menu.hidden_title')"
      @click="ed.toggleHiddenFiles()"
    >
      {{ t("editor:files_menu.hidden") }}
    </DropdownRow>
    <DropdownRow
      icon="ph-crosshair"
      :keys="REVEAL_KEY"
      :disabled="!ed.activeTabPath"
      @click="ed.revealActiveInTree()"
    >
      {{ t("editor:files_menu.reveal") }}
    </DropdownRow>
    <DropdownRow icon="ph-arrows-in-line-vertical" @click="ed.collapseAllFolders()">
      {{ t("editor:files_menu.collapse_all") }}
    </DropdownRow>
    <DropdownRow icon="ph-arrow-clockwise" @click="ed.loadSandboxFiles()">
      {{ t("editor:files_menu.refresh") }}
    </DropdownRow>
  </DropdownMenu>
</template>
